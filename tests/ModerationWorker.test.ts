import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { strToU8, zipSync } from "fflate";
import { FileInspector } from "../server/src/moderation/FileInspector";
import { decide, textSignals } from "../server/src/moderation/ModerationPolicy";
import { ModerationWorker, fileIdOf, type DriveSource, type Sql } from "../server/src/moderation/ModerationWorker";
import { communityHandler } from "../supabase/functions/_shared/communityService.ts";
import { Clock, FakeAuth, call } from "./support/PremiumBackendHarness.ts";

/* Step 6: automatic moderation (docs/COMMUNITY_MODERATION.md), Phase 1 - it never publishes. Hostile
 * files are built here; the queue and the re-checks run on a real Postgres with both migrations. */
const enc = (text: string) => new TextEncoder().encode(text);
const epub = (body: string, extra: Record<string, Uint8Array> = {}) => zipSync({ mimetype: strToU8("application/epub+zip"), "META-INF/container.xml": strToU8("<container/>"), "OEBPS/c1.xhtml": strToU8(`<html><body>${body}</body></html>`), ...extra });
const pdf = (body: string) => enc(`%PDF-1.4\n1 0 obj << ${body} >> endobj\nBT (Era uma vez) Tj ET\n%%EOF`);

describe("Inspeção do arquivo (sem guardar nada)", () => {
  const inspector = new FileInspector();
  it("EPUB e CBZ saudáveis passam; o texto do EPUB é lido para análise", () => {
    const book = inspector.inspect(epub("<p>Uma história tranquila.</p>"));
    assert.equal(book.format, "epub"); assert.equal(book.findings.filter(finding => finding.severity !== "info").length, 0);
    assert.match(book.texts[0]!.text, /Uma história tranquila/);
    const comic = inspector.inspect(zipSync({ "0001.jpg": new Uint8Array([0xff, 0xd8]), "ComicInfo.xml": strToU8("<x/>") }));
    assert.equal(comic.format, "cbz"); assert.equal(comic.images, 1); assert.equal(comic.complete, true);
  });

  it("EPUB com script, eventos, javascript: ou iframe é bloqueado", () => {
    for (const [body, code] of [["<script>x()</script>", "epub.script"], ['<img onerror="x()">', "epub.event_handler"], ['<a href="javascript:x()">a</a>', "epub.javascript_url"], ["<iframe src=x></iframe>", "epub.embedded_content"]] as const) {
      assert.ok(inspector.inspect(epub(body)).findings.some(finding => finding.code === code && finding.severity === "block"), code);
    }
  });

  it("PDF com JavaScript, ação de abrir, arquivo embutido; PDF criptografado fica incompleto", () => {
    assert.ok(inspector.inspect(pdf("/S /JavaScript /JS (app.alert(1))")).findings.some(finding => finding.code === "pdf.javascript"));
    assert.ok(inspector.inspect(pdf("/OpenAction << /S /Launch /F (x.exe) >>")).findings.some(finding => finding.code === "pdf.launch_action"));
    assert.ok(inspector.inspect(pdf("/EmbeddedFiles << >>")).findings.some(finding => finding.code === "pdf.embedded_file"));
    const encrypted = inspector.inspect(pdf("/Encrypt 5 0 R"));
    assert.equal(encrypted.complete, false);
    assert.match(inspector.inspect(pdf("/Type /Catalog")).texts[0]!.text, /Era uma vez/);
  });

  it("bomba de ZIP, caminho que sai da pasta, arquivo dentro de arquivo, executável, tipo desconhecido, RAR", () => {
    const bomb = zipSync({ "0001.jpg": new Uint8Array(20 * 1024 * 1024) }, { level: 9 });
    assert.ok(inspector.inspect(bomb).findings.some(finding => finding.code === "archive.zip_bomb"));
    assert.ok(inspector.inspect(zipSync({ "../../etc/passwd": strToU8("x"), "0001.jpg": new Uint8Array([1]) })).findings.some(finding => finding.code === "archive.unsafe_path"));
    assert.ok(inspector.inspect(zipSync({ "dentro.zip": new Uint8Array([1]), "0001.jpg": new Uint8Array([1]) })).findings.some(finding => finding.code === "archive.nested_or_executable"));
    assert.ok(inspector.inspect(zipSync({ "virus.exe": new Uint8Array([1]) })).findings.some(finding => finding.code === "archive.nested_or_executable"));
    assert.equal(inspector.inspect(enc("<html>not a book</html>")).findings[0]!.code, "file.unknown_type");
    assert.equal(inspector.inspect(enc("Rar!\x1a\x07\x00rest")).complete, false, "RAR: não inspecionado, vai para humano");
  });
});

describe("Decisão: nunca publica; inconclusivo vai para humano", () => {
  it("bloqueio → recusada; atenção ou análise incompleta → pendente; sem classificador de contexto → nunca 'aprovada'", () => {
    const clean = new FileInspector().inspect(epub("<p>ok</p>"));
    assert.equal(decide(clean, [], { contextClassifier: false }).verdict, "pending", "sem classificador de contexto o texto não foi lido de verdade");
    assert.equal(decide(clean, [], { contextClassifier: true }).verdict, "approved");
    assert.equal(decide(clean, [{ code: "text.link", severity: "attention" }], { contextClassifier: true }).verdict, "pending");
    assert.equal(decide(null, [], { contextClassifier: true }).verdict, "pending", "arquivo não analisado");
    assert.equal(decide(new FileInspector().inspect(epub("<script></script>")), [], { contextClassifier: true }).verdict, "rejected");
  });

  it("sinais de texto sem lista de palavrões: links, contatos, repetição; ficção com palavras fortes não é bloqueada", () => {
    const codes = (text: string) => textSignals([{ where: "synopsis", text }]).map(finding => finding.code);
    assert.deepEqual(codes("Veja em https://golpe.example e fale comigo: ana@x.com ou (11) 98765-4321"), ["text.link", "text.email", "text.phone"]);
    assert.deepEqual(codes("O vilão gritou que ia destruir a cidade em 2049. Uma luta brutal começou."), []);
    assert.deepEqual(codes(Array.from({ length: 40 }, () => "compre agora").join(" ")), ["text.repetitive"]);
  });
});

// ---- Queue and re-checks on a real Postgres. ----------------------------------------------------
const MIGRATIONS = ["supabase/migrations/202611290001_community.sql", "supabase/migrations/202612020001_community_moderation.sql"];
let migrated: Promise<PGlite> | null = null;
const open: PGlite[] = [], perTest: PGlite[] = [];
after(async () => { for (const db of open.splice(0)) await db.close().catch(() => undefined); });
afterEach(async () => { for (const db of perTest.splice(0)) await db.close().catch(() => undefined); });

/**
 * The worker's clock as in production: the real time (the database stamps the queue with its own now()),
 * which a test can still move forward (advance) to reach re-checks and retries. A fixed date would put
 * every job queued by the database "in the future" for the worker once that date has passed.
 */
class WallClock extends Clock {
  private readonly started = Date.now();
  public constructor() { super(Date.now()); }
  public override now = (): number => this.at + (Date.now() - this.started);
}

class FakeDriveFiles implements DriveSource {
  public files = new Map<string, { bytes: Uint8Array; md5: string; version: string } | "NOT_FOUND" | "NOT_SHARED">();
  public async metadata(fileId: string) {
    const file = this.files.get(fileId) ?? "NOT_FOUND";
    return typeof file === "string" ? file : { md5: file.md5, version: file.version, size: file.bytes.length, mimeType: "application/epub+zip" };
  }
  public async download(fileId: string, maxBytes: number) {
    const file = this.files.get(fileId);
    if (!file || typeof file === "string") return "NOT_FOUND" as const;
    return file.bytes.length > maxBytes ? new Uint8Array(0) : file.bytes;
  }
}

async function world() {
  migrated ??= PGlite.create().then(async db => { open.push(db); for (const file of MIGRATIONS) await db.exec(readFileSync(file, "utf8")); return db; });
  const db = await (await migrated).clone(); perTest.push(db);
  const wrap = (runner: { query: PGlite["query"] }): Sql => ({ query: async <T>(text: string, params: readonly unknown[] = []) => (await runner.query<T>(text, params as unknown[])).rows as T[], transaction: work => db.transaction(tx => work(wrap(tx))) });
  const sql = wrap(db), clock = new WallClock(), drive = new FakeDriveFiles();
  const handler = communityHandler({ sql: sql as never, auth: new FakeAuth(clock), now: clock.now, log: () => undefined });
  const worker = new ModerationWorker({ sql, drive, now: clock.now, log: () => undefined });
  const ok = async (uid: string, path: string, body: unknown = {}) => { const result = await call(handler, `/community${path}`, { uid, body }); assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body as Record<string, any>; };
  await sql.query("insert into community.moderators (uid) values ('mod')");
  await ok("ana", "/profile/save", { penName: "Ana Lume" });
  const submit = async (fileId: string, bytes: Uint8Array) => {
    drive.files.set(fileId, { bytes, md5: "a".repeat(32), version: "1" });
    const saved = await ok("ana", "/work/save", { kind: "book", title: "A Torre", synopsis: "Uma jovem sobe a torre que ninguém escalou.", genre: "fantasy",
      coverUrl: "https://drive.google.com/thumbnail?id=1Cover0000000", driveUrl: `https://drive.google.com/file/d/${fileId}/view` });
    return (await ok("ana", "/work/submit", { id: saved.work.id })).work.id as string;
  };
  return { sql, clock, drive, worker, ok, submit, handler };
}

describe("Fila de moderação (Postgres real)", () => {
  it("enviar coloca na fila; a análise classifica e ordena a fila; NADA é publicado sem o moderador", async () => {
    const { worker, ok, submit, sql } = await world();
    const id = await submit("1HealthyBook000", epub("<p>Uma história.</p>"));
    assert.equal(await worker.runOnce(), true);
    const [row] = await sql.query<{ status: string; auto_verdict: string }>("select status, auto_verdict from community.works where id = $1", [id]);
    assert.deepEqual(row, { status: "pending", auto_verdict: "pending" }, "sem classificador de contexto: pendente, nunca publicada");
    const queue = await ok("mod", "/mod/queue");
    assert.equal(queue.works[0].auto.verdict, "pending"); assert.ok(Array.isArray(queue.works[0].auto.reasons));
    assert.equal((await ok("bia", "/feed")).works.length, 0);
    await ok("mod", "/mod/review", { workId: id, decision: "approve" });
    const [approved] = await sql.query<{ approved_md5: string; approved_version: string }>("select approved_md5, approved_version from community.works where id = $1", [id]);
    assert.deepEqual(approved, { approved_md5: "a".repeat(32), approved_version: "1" }, "a aprovação guarda a impressão digital");
    assert.equal(await worker.runOnce(), false, "fila vazia");
  });

  it("arquivo malicioso: recusado com um código que o autor entende; link não compartilhado: pendente", async () => {
    const { worker, submit, sql } = await world();
    const bad = await submit("1MaliciousBook0", epub("<script>steal()</script>"));
    await worker.runOnce();
    const [row] = await sql.query<{ status: string; review_note: string }>("select status, review_note from community.works where id = $1", [bad]);
    assert.deepEqual(row, { status: "rejected", review_note: "AUTO:epub.script" });
    const hidden = await submit("1NotShared00000", epub("<p>ok</p>"));
    const { drive } = await world(); void drive;
    await sql.query("update community.works set drive_url = 'https://drive.google.com/file/d/1GhostFile00000/view' where id = $1", [hidden]);
    await worker.runOnce();
    const [link] = await sql.query<{ status: string; reasons: { code: string }[] }>("select w.status, r.reasons from community.works w join community.moderation_results r on r.work_id = w.id where w.id = $1", [hidden]);
    assert.equal(link!.status, "pending");
    assert.ok(link!.reasons.some(reason => reason.code === "link.not_found"));
  });

  it("re-verificação: arquivo trocado depois da aprovação sai do feed e volta para revisão; link quebrado esconde; voltou, reaparece", async () => {
    const { worker, ok, submit, sql, drive, clock } = await world();
    const id = await submit("1ApprovedBook00", epub("<p>v1</p>"));
    await worker.runOnce(); await ok("mod", "/mod/review", { workId: id, decision: "approve" });
    clock.advance(7 * 3_600_000);
    assert.equal(await worker.scheduleRechecks(), 1);
    await worker.runOnce();
    assert.equal((await ok("bia", "/feed")).works.length, 1, "mesmo arquivo: continua publicada");
    drive.files.set("1ApprovedBook00", "NOT_SHARED");
    clock.advance(7 * 3_600_000); await worker.scheduleRechecks(); await worker.runOnce();
    assert.equal((await sql.query<{ status: string }>("select status from community.works where id = $1", [id]))[0]!.status, "unavailable");
    assert.equal((await ok("bia", "/feed")).works.length, 0, "indisponível não aparece");
    drive.files.set("1ApprovedBook00", { bytes: epub("<p>v1</p>"), md5: "a".repeat(32), version: "1" });
    clock.advance(7 * 3_600_000); await worker.scheduleRechecks(); await worker.runOnce();
    assert.equal((await ok("bia", "/feed")).works.length, 1, "voltou igual: reaparece");
    drive.files.set("1ApprovedBook00", { bytes: epub("<p>trocado</p>"), md5: "b".repeat(32), version: "2" });
    clock.advance(7 * 3_600_000); await worker.scheduleRechecks(); await worker.runOnce();
    const [changed] = await sql.query<{ status: string; review_note: string }>("select status, review_note from community.works where id = $1", [id]);
    assert.deepEqual(changed, { status: "pending", review_note: "AUTO:file.changed_after_approval" });
    assert.equal((await ok("bia", "/feed")).works.length, 0);
    assert.equal((await sql.query("select 1 from community.moderation_jobs where work_id = $1 and kind = 'submit' and status = 'queued'", [id])).length, 1, "nova análise na fila");
  });

  it("'Ler' confere o arquivo na hora: trocado volta para revisão; sem a verificação, devolve o link", async () => {
    const { worker, ok, submit, sql } = await world();
    const id = await submit("1ReadCheck00000", epub("<p>ok</p>"));
    await worker.runOnce(); await ok("mod", "/mod/review", { workId: id, decision: "approve" });
    assert.match((await ok("bia", "/work/open", { id })).driveUrl, /1ReadCheck00000/);
    const checking = communityHandler({ sql: sql as never, auth: new FakeAuth(new Clock()), log: () => undefined, checkFile: async () => "changed" });
    const refused = await call(checking, "/community/work/open", { uid: "bia", body: { id } });
    assert.equal(refused.body.error?.message, "CHANGED_SINCE_APPROVAL");
    assert.equal((await sql.query<{ status: string }>("select status from community.works where id = $1", [id]))[0]!.status, "pending");
  });

  it("uma falha do próprio worker não culpa o autor: tenta de novo e, por fim, deixa para um humano", async () => {
    const { sql, submit, clock } = await world();
    await submit("1Flaky000000000", epub("<p>ok</p>"));
    const broken = new ModerationWorker({ sql, drive: { metadata: async () => { throw new Error("boom"); }, download: async () => "UNAVAILABLE" }, now: clock.now, log: () => undefined });
    for (let attempt = 0; attempt < ModerationWorker.MAX_ATTEMPTS; attempt++) { clock.advance(3_600_000); await broken.runOnce(); }
    const [job] = await sql.query<{ status: string }>("select status from community.moderation_jobs");
    assert.equal(job!.status, "failed");
    assert.equal((await sql.query<{ status: string }>("select status from community.works"))[0]!.status, "pending", "a obra não é recusada por erro nosso");
  });

  it("utilitários", () => {
    assert.equal(fileIdOf("https://drive.google.com/file/d/1AbCdEfGhIjKl/view"), "1AbCdEfGhIjKl");
    assert.equal(fileIdOf("https://drive.google.com/drive/folders/1AbCdEfGhIjKl"), null);
  });
});
