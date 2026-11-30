import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { CommunityService, communityHandler, driveLink, imageLink } from "../supabase/functions/_shared/communityService.ts";
import type { Sql } from "../supabase/functions/_shared/sql.ts";
import { Clock, FakeAuth, call } from "./support/PremiumBackendHarness.ts";

/* Comunidade Lumeo's backend (supabase/functions/community) on a real Postgres (PGlite, in memory)
 * with its real migration and simulated Firebase sign-ins. Nothing leaves the machine, nothing is
 * applied to any real project. */
const MIGRATION = "supabase/migrations/202611290001_community.sql";
let migrated: Promise<PGlite> | null = null;
const open: PGlite[] = [], perTest: PGlite[] = [];
after(async () => { for (const db of open.splice(0)) await db.close().catch(() => undefined); });
afterEach(async () => { for (const db of perTest.splice(0)) await db.close().catch(() => undefined); });

async function world() {
  migrated ??= PGlite.create().then(async db => { open.push(db); await db.exec(readFileSync(MIGRATION, "utf8")); return db; });
  const db = await (await migrated).clone(); perTest.push(db);
  const wrap = (runner: { query: PGlite["query"] }): Sql => ({
    query: async <T>(text: string, params: readonly unknown[] = []) => (await runner.query<T>(text, params as unknown[])).rows,
    transaction: work => db.transaction(tx => work(wrap(tx))),
  });
  const sql = wrap(db), clock = new Clock(), handler = communityHandler({ sql, auth: new FakeAuth(clock), now: clock.now, log: () => undefined });
  const api = async (uid: string, path: string, body: unknown = {}) => call(handler, `/community${path}`, { uid, body });
  const ok = async (uid: string, path: string, body: unknown = {}) => { const result = await api(uid, path, body); assert.equal(result.status, 200, `${path}: ${JSON.stringify(result.body)}`); return result.body as Record<string, any>; };
  const profile = (uid: string, penName = `Autor ${uid}`) => ok(uid, "/profile/save", { penName, bio: "Escrevo histórias." });
  /** A complete work, saved and submitted. */
  const submitted = async (uid: string, extra: Record<string, unknown> = {}) => {
    const saved = await ok(uid, "/work/save", { kind: "comic", title: "A Torre", synopsis: "Uma jovem sobe a torre que ninguém jamais escalou.", genre: "Fantasia",
      coverUrl: "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQ&sz=w800", driveUrl: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrS/view?usp=sharing", aiUsage: "none", ...extra });
    return (await ok(uid, "/work/submit", { id: saved.work.id })).work;
  };
  await sql.query("insert into community.moderators (uid) values ('mod')");
  return { sql, db, api, ok, profile, submitted, service: new CommunityService({ sql, auth: new FakeAuth(clock), now: clock.now }) };
}

describe("Comunidade: entradas validadas", () => {
  it("aceita só links do Google Drive e imagens dos servidores do Google", () => {
    assert.deepEqual(driveLink("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrS/view?usp=sharing"), { url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrS/view", id: "1AbCdEfGhIjKlMnOpQrS", folder: false });
    assert.equal(driveLink("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrS")?.folder, true);
    assert.throws(() => driveLink("https://example.com/file/d/1AbCdEfGhIjKlMnOpQrS"));
    assert.throws(() => driveLink("javascript:alert(1)"));
    assert.equal(imageLink("https://lh3.googleusercontent.com/a/abc", "PHOTO"), "https://lh3.googleusercontent.com/a/abc");
    assert.throws(() => imageLink("https://evil.example/cover.jpg", "COVER"));
    assert.throws(() => imageLink("http://drive.google.com/thumbnail?id=x", "COVER"));
  });

  it("sem login nada responde", async () => {
    const { db } = await world();
    const handler = communityHandler({ sql: { query: async () => [], transaction: async () => { throw new Error(); } }, auth: new FakeAuth(new Clock()), log: () => undefined });
    assert.equal((await call(handler, "/community/feed", {})).status, 401);
    void db;
  });
});

describe("Comunidade: publicação com revisão", () => {
  it("uma obra nunca fica pública sozinha: rascunho -> revisão -> aprovada pelo moderador", async () => {
    const { ok, api, profile, submitted } = await world();
    assert.equal((await api("ana", "/work/save", { kind: "book", title: "x" })).body.error?.message, "PROFILE_REQUIRED");
    await profile("ana");
    const work = await submitted("ana");
    assert.equal(work.status, "pending");
    assert.equal((await ok("bia", "/feed")).works.length, 0, "pendente não aparece no feed");
    assert.equal((await api("bia", "/work", { id: work.id })).status, 404, "nem para quem tem o id");
    assert.equal((await api("ana", "/mod/review", { workId: work.id, decision: "approve" })).status, 403, "só moderador aprova");
    await ok("mod", "/mod/review", { workId: work.id, decision: "approve" });
    const feed = await ok("bia", "/feed");
    assert.deepEqual(feed.works.map((item: { title: string }) => item.title), ["A Torre"]);
    assert.equal(feed.works[0].reviewNote, null);
    assert.deepEqual(feed.genres, [{ genre: "Fantasia", works: 1 }]);
  });

  it("obra incompleta não vai para revisão; rejeitada volta ao autor com o motivo", async () => {
    const { ok, api, profile } = await world();
    await profile("ana");
    const draft = await ok("ana", "/work/save", { kind: "book", title: "Rascunho", synopsis: "curta" });
    const refused = await api("ana", "/work/submit", { id: draft.work.id });
    assert.equal(refused.status, 412);
    assert.match(String(refused.body.error?.message), /INCOMPLETE:SYNOPSIS,GENRE,COVER,DRIVE_URL/);
    const full = await ok("ana", "/work/save", { id: draft.work.id, kind: "book", title: "Rascunho", synopsis: "Uma história longa o bastante para a sinopse.", genre: "Drama",
      coverUrl: "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQ", driveUrl: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrS/view" });
    await ok("ana", "/work/submit", { id: full.work.id });
    assert.equal((await api("mod", "/mod/review", { workId: full.work.id, decision: "reject" })).status, 400, "rejeitar exige motivo");
    await ok("mod", "/mod/review", { workId: full.work.id, decision: "reject", note: "Capa com marca d'água de terceiros." });
    const mine = await ok("ana", "/mine");
    assert.equal(mine.works[0].status, "rejected");
    assert.equal(mine.works[0].reviewNote, "Capa com marca d'água de terceiros.");
    assert.equal((await ok("ana", "/work/submit", { id: full.work.id })).work.status, "pending", "corrigida, volta à fila");
  });

  it("editar uma obra publicada a devolve para revisão", async () => {
    const { ok, profile, submitted } = await world();
    await profile("ana");
    const work = await submitted("ana");
    await ok("mod", "/mod/review", { workId: work.id, decision: "approve" });
    const edited = await ok("ana", "/work/save", { id: work.id, kind: "comic", title: "A Torre (nova versão)", synopsis: "Uma jovem sobe a torre que ninguém jamais escalou.", genre: "Fantasia",
      coverUrl: "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQ", driveUrl: "https://drive.google.com/file/d/1ZyXwVuTsRqPoNmLkJ/view" });
    assert.equal(edited.work.status, "pending");
    assert.equal((await ok("bia", "/feed")).works.length, 0);
  });
});

describe("Comunidade: interação", () => {
  it("curtir, comentar, responder e sugerir; contadores certos", async () => {
    const { ok, profile, submitted } = await world();
    await profile("ana");
    const work = await submitted("ana");
    await ok("mod", "/mod/review", { workId: work.id, decision: "approve" });
    assert.deepEqual(await ok("bia", "/like", { workId: work.id }), { liked: true, likes: 1 });
    assert.deepEqual(await ok("bia", "/like", { workId: work.id }), { liked: true, likes: 1 }, "curtir duas vezes conta uma");
    const first = await ok("bia", "/comment", { workId: work.id, body: "Que capa linda!" });
    await ok("ana", "/comment", { workId: work.id, parentId: first.id, body: "Obrigada!" });
    await ok("caio", "/comment", { workId: work.id, kind: "suggestion", body: "O capítulo 2 podia ser mais curto." });
    const { comments } = await ok("bia", "/comments", { workId: work.id });
    assert.equal(comments.length, 3);
    assert.equal(comments[1].parentId, first.id);
    assert.equal(comments[2].kind, "suggestion");
    assert.equal((await ok("bia", "/work", { id: work.id })).work.comments, 3);
    await ok("ana", "/comment/delete", { id: comments[2].id });
    assert.equal((await ok("bia", "/work", { id: work.id })).work.comments, 2, "a autora pode tirar comentários da própria obra");
    const page = await ok("bia", "/author", { uid: "ana" });
    assert.equal(page.works.length, 1);
    await ok("bia", "/follow", { authorUid: "ana" });
    assert.equal((await ok("bia", "/author", { uid: "ana" })).followers, 1);
    assert.equal((await ok("bia", "/feed", { scope: "following" })).works.length, 1);
  });

  it("limite de comentários por hora", async () => {
    const { ok, api, profile, submitted, sql } = await world();
    await profile("ana");
    const work = await submitted("ana");
    await ok("mod", "/mod/review", { workId: work.id, decision: "approve" });
    await sql.query(`insert into community.comments (work_id, author_uid, body) select $1, 'spam', 'oi' from generate_series(1, 30)`, [work.id]);
    assert.equal((await api("spam", "/comment", { workId: work.id, body: "mais um" })).status, 429);
  });
});

describe("Comunidade: denúncia, bloqueio e moderação", () => {
  it("bloquear esconde as obras e os comentários de quem foi bloqueado e impede comentar", async () => {
    const { ok, api, profile, submitted } = await world();
    await profile("ana");
    const work = await submitted("ana");
    await ok("mod", "/mod/review", { workId: work.id, decision: "approve" });
    await ok("bia", "/comment", { workId: work.id, body: "Comentário da Bia" });
    await ok("ana", "/block", { uid: "bia" });
    assert.equal((await ok("bia", "/feed")).works.length, 0, "quem foi bloqueado não vê mais a obra");
    assert.equal((await api("bia", "/comment", { workId: work.id, body: "de novo" })).status, 404);
    assert.equal((await ok("ana", "/comments", { workId: work.id })).comments.length, 0, "quem bloqueou não vê os comentários");
    assert.deepEqual((await ok("ana", "/blocks")).blocked.map((item: { uid: string }) => item.uid), ["bia"]);
  });

  it("denúncia vai para a fila; moderador remove a obra ou suspende o autor", async () => {
    const { ok, api, profile, submitted } = await world();
    await profile("ana");
    const work = await submitted("ana");
    await ok("mod", "/mod/review", { workId: work.id, decision: "approve" });
    await ok("bia", "/report", { targetType: "work", targetId: work.id, reason: "copyright", details: "Cópia de outra HQ." });
    await ok("caio", "/report", { targetType: "work", targetId: work.id, reason: "copyright" });
    const queue = await ok("mod", "/mod/queue");
    assert.equal(queue.reports.length, 2);
    assert.equal(queue.reports[0].total, 2);
    assert.equal(queue.reports[0].summary, "A Torre");
    assert.equal((await api("bia", "/mod/queue")).status, 403);
    await ok("mod", "/mod/resolve", { reportId: queue.reports[0].id, action: "suspend", note: "Plágio confirmado." });
    assert.equal((await ok("mod", "/mod/queue")).reports.length, 0, "as denúncias do mesmo alvo fecham juntas");
    assert.equal((await ok("bia", "/feed")).works.length, 0, "obras de autor suspenso somem");
    assert.equal((await api("ana", "/work/save", { kind: "book", title: "Outra" })).body.error?.message, "SUSPENDED");
  });

  it("excluir a conta apaga tudo da pessoa na Comunidade", async () => {
    const { ok, profile, submitted, service, sql } = await world();
    await profile("ana"); await profile("bia");
    const work = await submitted("ana");
    await ok("mod", "/mod/review", { workId: work.id, decision: "approve" });
    const other = await submitted("bia");
    await ok("mod", "/mod/review", { workId: other.id, decision: "approve" });
    await ok("ana", "/like", { workId: other.id });
    await ok("ana", "/comment", { workId: other.id, body: "Adorei" });
    await ok("ana", "/follow", { authorUid: "bia" });
    await service.eraseAccount("ana");
    for (const [table, column] of [["authors", "uid"], ["works", "author_uid"], ["likes", "uid"], ["comments", "author_uid"], ["follows", "follower_uid"]] as const) {
      assert.equal((await sql.query(`select 1 from community.${table} where ${column} = 'ana'`)).length, 0, table);
    }
    const left = (await ok("caio", "/work", { id: other.id })).work;
    assert.deepEqual([left.likes, left.comments], [0, 0], "os contadores da obra da Bia descontam a Ana");
  });

  it("a migração deixa o schema fechado: RLS ligado em todas as tabelas", async () => {
    const { sql } = await world();
    const tables = await sql.query<{ tablename: string; rowsecurity: boolean }>("select tablename, rowsecurity from pg_tables where schemaname = 'community'");
    assert.ok(tables.length >= 9);
    assert.ok(tables.every(table => table.rowsecurity), "RLS em todas");
    const code = readFileSync(MIGRATION, "utf8").split("\n").filter(line => !line.trim().startsWith("--")).join("\n");
    assert.doesNotMatch(code, /create policy|storage\.|grant /i, "nenhuma política pública, nenhum grant e nada no Storage");
  });
});

describe("Comunidade: escala do feed", () => {
  it("cursor composto: obras publicadas no mesmo instante nunca somem nem repetem entre páginas", async () => {
    const { ok, profile, sql } = await world();
    await profile("ana");
    await sql.query(`insert into community.works (author_uid, kind, title, synopsis, genre, status, published_at)
      select 'ana', 'book', 'Obra ' || n, 'Sinopse longa o suficiente.', 'drama', 'published', '2026-12-01T10:00:00Z' from generate_series(1, 45) n`);
    const seen = new Set<string>(); let before: string | null = null, pages = 0;
    do {
      const page = await ok("bia", "/feed", { limit: 20, ...(before ? { before } : {}) });
      for (const work of page.works as { id: string }[]) { assert.equal(seen.has(work.id), false, "repetida"); seen.add(work.id); }
      before = page.next; pages++;
    } while (before && pages < 10);
    assert.equal(seen.size, 45);
    const plan = await sql.query<{ "QUERY PLAN": string }>("explain select id from community.works where status = 'published' order by published_at desc, id desc limit 20");
    assert.ok(plan.length > 0);
  });
});
