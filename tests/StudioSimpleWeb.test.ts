import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { strToU8, zipSync } from "fflate";
import type { CommunityWork, WorkDraft } from "../src/community/CommunityTypes";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { STUDIO_WEB_EN, STUDIO_WEB_ES, STUDIO_WEB_PT, STUDIO_WEB_PT_PT } from "../src/i18n/locales/studioWeb";
import { EpubReader } from "../src/studio/media/EpubReader";
import { PublicDriveFailure, PublicDriveFiles } from "../src/studio/media/PublicDriveFiles";
import { PAGE_FILE_ACCEPT, pageFileKind } from "../src/studio/media/StudioPageImporter";
import { PublishProblemError, StudioPublication, type PublishCommunity, type PublishSource } from "../src/studio/publish/StudioPublication";
import { BackgroundColor } from "../src/studio/visual/BackgroundColor";
import { drawElement } from "../src/studio/visual/SceneRenderer";
import { blankPage, importedPage, PAGE_BASE, PAINT_MAX_POINTS, paintElement, readVisualDocument, type PaintEl, type VisualDocument } from "../src/studio/visual/VisualDocument";
import { VisualEditorModel } from "../src/studio/visual/VisualEditorModel";
import { StudioUi } from "../src/views/studio/StudioUi";

/* The simpler Estúdio of the Lumeo Web: "Apagar" and the brush (strokes kept in the page and drawn by
 * the same code as the exports), the imported page's picture swapped or removed, pages and chapters
 * from EPUB, files from a Google Drive link with the public key (no sign-in), and "Publicar" from the
 * editor: the file sent to the author's Drive or a pasted link, then moderation. The Android app keeps
 * its Estúdio as it is. */
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function documentWith(pages: VisualDocument["pages"]): VisualDocument {
  return { schema: 2, projectId: "p1", width: 1000, height: 1500, revision: 0, cover: blankPage(), pages };
}

describe("Estúdio simples: Apagar e pincel", () => {
  it("o traço guarda a caixa dos pontos e os pontos relativos a ela", () => {
    const stroke = paintElement([100, 200, 150, 260, 300, 210], "#f0e8d0", 40)!;
    assert.equal(stroke.type, "paint");
    assert.deepEqual([stroke.x, stroke.y, stroke.w, stroke.h], [80, 180, 240, 100]);
    assert.deepEqual(stroke.points, [20, 20, 70, 80, 220, 30]);
    assert.equal(stroke.color, "#f0e8d0");
    assert.equal(paintElement([], "#ffffff", 20), null, "sem pontos, nada");
    assert.equal(paintElement([Number.NaN, 1], "#ffffff", 20), null);
    assert.equal(paintElement([10, 10], "javascript:alert(1)", 20)!.color, "#ffffff", "só cores #rrggbb");
    assert.equal(paintElement([10, 10], "#000000", 99999)!.size, 400, "tamanho limitado");
  });

  it("traço longo é afinado, não cortado: começa e termina no mesmo lugar", () => {
    const points: number[] = [];
    for (let index = 0; index < 9000; index++) points.push(index / 10, (index % 50) + 100);
    const stroke = paintElement(points, "#ffffff", 30)!;
    assert.ok(stroke.points.length <= PAINT_MAX_POINTS * 2 + 2);
    assert.equal(stroke.points[0]! + stroke.x, 0);
    assert.equal(Math.round(stroke.points[stroke.points.length - 2]! + stroke.x), 900);
  });

  it("o documento salvo mantém traços válidos e descarta os estragados", () => {
    const good = paintElement([10, 10, 50, 50], "#ffffff", 20)!;
    const bad = { ...good, id: "bad", points: ["x", 1] } as unknown as PaintEl;
    const read = readVisualDocument(JSON.parse(JSON.stringify(documentWith([{ id: "a", background: "#ffffff", elements: [good, bad, { id: "z", type: "video" } as never] }]))));
    assert.deepEqual(read!.pages[0]!.elements.map(element => element.id), [good.id]);
  });

  it("é desenhado pelo mesmo código das exportações: linha redonda na cor do traço", () => {
    const calls: string[] = [];
    const context = new Proxy({} as Record<string, unknown>, {
      get: (target, key) => key in target ? target[key as string] : (...args: unknown[]) => { calls.push(`${String(key)}(${args.map(value => typeof value === "number" ? Math.round(value) : String(value)).join(",")})`); },
      set: (target, key, value) => { target[key as string] = value; calls.push(`${String(key)}=${String(value)}`); return true; },
    }) as unknown as CanvasRenderingContext2D;
    drawElement(context, paintElement([100, 100, 200, 100], "#123456", 30)!, () => null);
    assert.ok(calls.includes("strokeStyle=#123456") && calls.includes("lineCap=round") && calls.includes("lineWidth=30"));
    assert.ok(calls.some(call => call.startsWith("moveTo(")) && calls.some(call => call.startsWith("lineTo(")) && calls.includes("stroke()"));
    const dot: string[] = []; calls.length = 0;
    drawElement(context, paintElement([100, 100], "#123456", 30)!, () => null);
    dot.push(...calls);
    assert.ok(dot.some(call => call.startsWith("arc(")) && dot.includes("fill()"), "um toque só vira um ponto");
  });

  it("cada traço é um passo de desfazer; a imagem da página troca ou sai mesmo bloqueada", () => {
    const page = importedPage("img-1", { width: 1200, height: 1800 });
    const model = new VisualEditorModel(documentWith([page]), "pages");
    model.addPaint(paintElement([10, 10, 90, 90], "#ffffff", 30)!);
    assert.equal(model.page.elements.at(-1)!.type, "paint");
    model.undo();
    assert.equal(model.page.elements.some(element => element.type === "paint"), false);
    const base = model.page.elements.find(element => element.name === PAGE_BASE)!;
    assert.equal(base.locked, true);
    model.replaceBase("img-2");
    assert.equal((model.page.elements.find(element => element.name === PAGE_BASE) as { imageId: string }).imageId, "img-2");
    model.update(base.id, { locked: false });
    assert.equal(model.page.elements.find(element => element.name === PAGE_BASE)!.locked, false, "desbloquear para mover");
    model.remove(base.id);
    assert.equal(model.page.elements.some(element => element.name === PAGE_BASE), false);
    model.undo();
    assert.equal(model.page.elements.some(element => element.name === PAGE_BASE), true);
  });

  it("Apagar usa a cor do papel, não a das letras", () => {
    const pixels: number[] = [];
    for (let index = 0; index < 400; index++) {
      const ink = index % 5 === 0; // 20% letra preta, 80% papel creme (com ruído de JPEG)
      pixels.push(ink ? 12 : 244 + (index % 3), ink ? 10 : 236 - (index % 2), ink ? 14 : 214, 255);
    }
    const color = BackgroundColor.dominant(pixels);
    assert.match(color, /^#f[0-9a-f]e[0-9a-f]d[0-9a-f]$/);
    assert.equal(BackgroundColor.dominant([0, 0, 0, 0], "#abcdef"), "#abcdef", "transparente: a cor da página");
  });
});

/** A small EPUB: a contents page, two chapters, and a picture page. */
function epub(): Uint8Array {
  const xhtml = (body: string): Uint8Array => strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title><style>p{}</style></head><body>${body}</body></html>`);
  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8('<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    "OEBPS/content.opf": strToU8(`<package><manifest>
      <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="c1" href="text/one.xhtml" media-type="application/xhtml+xml"/>
      <item id="c2" href="text/two%20b.xhtml" media-type="application/xhtml+xml"/>
      <item id="p1" href="text/page.xhtml" media-type="application/xhtml+xml"/>
      <item id="i1" href="images/p1.png" media-type="image/png"/>
      <item id="i2" href="images/cover.jpg" media-type="image/jpeg"/>
    </manifest><spine><itemref idref="nav"/><itemref idref="c1"/><itemref idref="c2"/><itemref idref="p1"/></spine></package>`),
    "OEBPS/nav.xhtml": xhtml("<nav><ol><li>Sumário</li></ol></nav>"),
    "OEBPS/text/one.xhtml": xhtml("<h1>O Começo</h1><p>Era uma vez &amp; outra vez&hellip;</p><p>Segundo&nbsp;parágrafo.<br/>Linha.</p><script>alert(1)</script>"),
    "OEBPS/text/two b.xhtml": xhtml("<h2>Capítulo &#8220;Dois&#8221;</h2><div>Texto do dois.</div>"),
    "OEBPS/text/page.xhtml": xhtml('<div><img src="../images/p1.png" alt=""/></div>'),
    "OEBPS/images/p1.png": new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
    "OEBPS/images/cover.jpg": new Uint8Array([255, 216, 255, 1]),
  });
}

describe("Estúdio simples: EPUB", () => {
  it("capítulos na ordem de leitura, com título, texto limpo e sem o sumário", () => {
    const chapters = new EpubReader(epub()).chapters();
    assert.deepEqual(chapters.map(chapter => chapter.title), ["O Começo", "Capítulo “Dois”"]);
    assert.equal(chapters[0]!.body, "Era uma vez & outra vez…\n\nSegundo parágrafo.\nLinha.");
    assert.ok(!chapters[0]!.body.includes("alert"), "scripts fora");
    assert.equal(chapters[1]!.body, "Texto do dois.");
  });

  it("páginas de imagem na ordem de leitura (HQ em EPUB)", () => {
    const pictures = new EpubReader(epub()).pictures();
    assert.deepEqual(pictures.map(picture => [picture.name, picture.type]), [["p1.png", "image/png"]]);
  });

  it("EPUB é aceito no importador de páginas; arquivo que não é EPUB é recusado", () => {
    assert.equal(pageFileKind({ name: "livro.EPUB", type: "" }), "epub");
    assert.equal(pageFileKind({ name: "x", type: "application/epub+zip" }), "epub");
    assert.ok(PAGE_FILE_ACCEPT.includes(".epub"));
    assert.throws(() => new EpubReader(zipSync({ "a.txt": strToU8("oi") })), /EPUB_INVALID/);
  });
});

/** A Drive transport answering like Google, without the network. */
class FakeTransport {
  public readonly paths: string[] = [];
  public constructor(private readonly answers: Record<string, () => Response>, public configured = true) {}
  public async request(path: string): Promise<Response> {
    this.paths.push(path);
    const key = Object.keys(this.answers).find(prefix => path.startsWith(prefix));
    if (!key) return new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), { status: 404 });
    return this.answers[key]!();
  }
}
const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

describe("Estúdio simples: link do Google Drive sem entrar com o Google", () => {
  it("lê links de arquivo e de pasta (com resourcekey) e recusa o resto", () => {
    assert.deepEqual(PublicDriveFiles.parse("https://drive.google.com/file/d/AbC_123-xyz/view?usp=sharing"), { kind: "file", id: "AbC_123-xyz" });
    assert.deepEqual(PublicDriveFiles.parse("https://drive.google.com/drive/folders/Fold3r_1234567?resourcekey=0-key_1"), { kind: "folder", id: "Fold3r_1234567", resourceKey: "0-key_1" });
    assert.throws(() => PublicDriveFiles.parse("https://example.com/x"), (error: unknown) => error instanceof PublicDriveFailure && error.code === "INVALID_LINK");
  });

  it("pasta: só os arquivos que o Estúdio usa, na ordem do Drive; baixa cada um como um arquivo do dispositivo", async () => {
    const transport = new FakeTransport({
      "files/FOLDER1234?": () => json({ id: "FOLDER1234", name: "HQ", mimeType: "application/vnd.google-apps.folder" }),
      "files?": () => json({ files: [
        { id: "a", name: "01.pdf", mimeType: "application/pdf", size: "2048" },
        { id: "b", name: "notas.txt", mimeType: "text/plain", size: "10" },
        { id: "c", name: "sub", mimeType: "application/vnd.google-apps.folder" },
        { id: "d", name: "02.cbz", mimeType: "application/zip", size: "4096" },
      ] }),
      "files/a?alt=media": () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 }),
    });
    const drive = new PublicDriveFiles(transport, file => pageFileKind({ name: file.name, type: file.mimeType }) !== null);
    const files = await drive.list("https://drive.google.com/drive/folders/FOLDER1234");
    assert.deepEqual(files.map(file => file.name), ["01.pdf", "02.cbz"]);
    assert.ok(transport.paths.some(path => path.includes("in+parents") || path.includes("in%20parents")), "lista a pasta");
    const file = await drive.download(files[0]!);
    assert.equal(file.name, "01.pdf"); assert.equal(file.type, "application/pdf"); assert.equal(file.size, 4);
    assert.ok(transport.paths.every(path => !/key=/.test(path)), "a chave vai no cabeçalho, nunca no endereço");
  });

  it("sem chave, sem arquivo útil, grande demais: cada caso com seu motivo", async () => {
    const accepts = (file: { name: string; mimeType: string }): boolean => pageFileKind({ name: file.name, type: file.mimeType }) !== null;
    const code = async (promise: Promise<unknown>): Promise<string> => { try { await promise; return "ok"; } catch (error) { return (error as PublicDriveFailure).code; } };
    assert.equal(await code(new PublicDriveFiles(new FakeTransport({}, false), accepts).list("https://drive.google.com/file/d/ABCDEFGHIJ/view")), "NOT_CONFIGURED");
    const text = new FakeTransport({ "files/ABCDEFGHIJ?": () => json({ id: "ABCDEFGHIJ", name: "a.txt", mimeType: "text/plain", size: "3" }) });
    assert.equal(await code(new PublicDriveFiles(text, accepts).list("https://drive.google.com/file/d/ABCDEFGHIJ/view")), "EMPTY");
    const huge = new FakeTransport({ "files/ABCDEFGHIJ?": () => json({ id: "ABCDEFGHIJ", name: "a.pdf", mimeType: "application/pdf", size: String(PublicDriveFiles.MAX_BYTES + 1) }) });
    assert.equal(await code(new PublicDriveFiles(huge, accepts).list("https://drive.google.com/file/d/ABCDEFGHIJ/view")), "TOO_LARGE");
    const closed = new FakeTransport({ "files/ABCDEFGHIJ?": () => json({ error: { errors: [{ reason: "notFound" }] } }, 404) });
    assert.equal(await code(new PublicDriveFiles(closed, accepts).list("https://drive.google.com/file/d/ABCDEFGHIJ/view")), "NOT_FOUND");
  });

  it("recusas do Google: chave recusada, arquivo fechado, inexistente", () => {
    assert.equal(PublicDriveFiles.classify(403, "PERMISSION_DENIED", "Permission denied on the service"), "KEY_REJECTED");
    assert.equal(PublicDriveFiles.classify(400, "keyInvalid"), "KEY_REJECTED");
    assert.equal(PublicDriveFiles.classify(403, "insufficientFilePermissions"), "NOT_PUBLIC");
    assert.equal(PublicDriveFiles.classify(404, "notFound"), "NOT_FOUND");
  });

  it("conferir o link de uma obra: aberto, fechado ou não dá para saber agora", async () => {
    const open = new PublicDriveFiles(new FakeTransport({ "files/OPEN123456?": () => json({ id: "OPEN123456" }) }));
    assert.equal(await open.check("https://drive.google.com/file/d/OPEN123456/view"), "public");
    const shut = new PublicDriveFiles(new FakeTransport({ "files/SHUT123456?": () => json({ error: {} }, 404) }));
    assert.equal(await shut.check("https://drive.google.com/file/d/SHUT123456/view"), "not-public");
    const nokey = new PublicDriveFiles(new FakeTransport({}, false));
    assert.equal(await nokey.check("https://drive.google.com/file/d/ANY1234567/view"), "unknown");
    const refused = new PublicDriveFiles(new FakeTransport({ "files/KEY1234567?": () => json({ error: { status: "PERMISSION_DENIED", message: "Permission denied on the service" } }, 403) }));
    assert.equal(await refused.check("https://drive.google.com/file/d/KEY1234567/view"), "unknown", "chave recusada não culpa o autor");
  });
});

/** The Community as publishing sees it, recording what happens. */
class FakeCommunity implements PublishCommunity {
  public readonly saved: WorkDraft[] = [];
  public readonly uploads: Array<{ name: string; folder: string; role: string }> = [];
  public readonly submitted: string[] = [];
  public readonly links = new Map<string, string | null>();
  public constructor(private readonly withDrive = true, private readonly existing: string | null = null) {}
  public readonly profiles: string[] = [];
  public readonly api = {
    saveProfile: async (input: { penName: string }): Promise<unknown> => { this.profiles.push(input.penName); return input; },
    saveWork: async (draft: WorkDraft): Promise<CommunityWork> => { this.saved.push(draft); return { id: draft.id ?? "w1", status: draft.id ? "published" : "draft" } as CommunityWork; },
    submit: async (id: string): Promise<CommunityWork> => { this.submitted.push(id); return { id, status: "pending" } as CommunityWork; },
  };
  public get drive(): PublishCommunity["drive"] {
    return this.withDrive ? { publish: async (name, _type, _bytes, placement) => { this.uploads.push({ name, folder: placement.folder, role: placement.role }); return { fileId: `id-${this.uploads.length}`, viewUrl: `https://drive.google.com/file/d/id-${this.uploads.length}/view`, md5: null, version: null }; } } : null;
  }
  public async workOf(): Promise<string | null> { return this.existing; }
  public async link(projectId: string, workId: string | null): Promise<void> { this.links.set(projectId, workId); }
}
const source: PublishSource = {
  projectId: "proj-1",
  export: async (format, progress) => { progress(1, 1); return { name: `obra.${format}`, mimeType: "application/pdf", bytes: new Uint8Array([1]) }; },
  cover: async () => ({ bytes: new Uint8Array([2]) }),
};
const details = { title: "  Minha HQ ", synopsis: "Uma história de piratas no céu.", genre: "fantasy", language: "pt-BR", aiUsage: "assisted" as const, aiNotes: "" };

describe("Estúdio simples: Publicar", () => {
  it("diz o que falta antes de enviar", () => {
    const publication = new StudioPublication(new FakeCommunity(), "comic", source, async () => "public");
    assert.equal(publication.problem({ ...details, title: " " }, { mode: "upload", format: "pdf" }), "missingTitle");
    assert.equal(publication.problem({ ...details, synopsis: "Curta demais." }, { mode: "upload", format: "pdf" }), "shortSynopsis", "a Comunidade exige 20 caracteres");
    assert.equal(publication.problem(details, { mode: "link", url: "https://drive.google.com/drive/folders/FOLDERabcdef" }), "missingCover", "pasta sem capa");
    assert.equal(publication.problem(details, { mode: "link", url: "https://drive.google.com/drive/folders/FOLDERabcdef", cover: "https://drive.google.com/drive/folders/X1234567890" }), "invalidCover");
    assert.equal(publication.problem({ ...details, genre: "" }, { mode: "upload", format: "pdf" }), "missingGenre");
    assert.equal(publication.problem(details, { mode: "link", url: "" }), "missingLink");
    assert.equal(publication.problem(details, { mode: "link", url: "https://example.com" }), "invalidLink");
    assert.equal(new StudioPublication(new FakeCommunity(false), "comic", source, async () => "public").problem(details, { mode: "upload", format: "pdf" }), "uploadUnavailable");
    assert.equal(publication.problem(details, { mode: "upload", format: "pdf" }), null);
  });

  it("envio automático: arquivo e capa na pasta da HQ do autor, link público na obra, moderação", async () => {
    const community = new FakeCommunity();
    const steps: string[] = [];
    const result = await new StudioPublication(community, "comic", source, async () => "public").publish(details, { mode: "upload", format: "pdf" }, step => steps.push(step.step));
    assert.deepEqual(community.uploads, [{ name: "obra.pdf", folder: "publicComics", role: "workFile" }, { name: "capa-lumeo.jpg", folder: "publicComics", role: "workCover" }]);
    const draft = community.saved[0]!;
    assert.equal(draft.title, "Minha HQ"); assert.equal(draft.format, "pdf"); assert.equal(draft.kind, "comic");
    assert.equal(draft.driveUrl, "https://drive.google.com/file/d/id-1/view");
    assert.match(draft.coverUrl!, /thumbnail\?id=id-2/);
    assert.deepEqual(community.submitted, ["w1"]); assert.equal(result.work.status, "pending");
    assert.equal(community.links.get("proj-1"), "w1", "o projeto fica ligado à obra");
    assert.deepEqual(steps, ["exporting", "uploading", "sending"]);
  });

  it("primeira obra: o perfil de autor é criado com o nome de autor, antes de enviar", async () => {
    const community = new FakeCommunity();
    const publication = new StudioPublication(community, "comic", source, async () => "public");
    publication.needsAuthor = true;
    assert.equal(publication.problem(details, { mode: "upload", format: "pdf" }), "missingPenName");
    await publication.publish({ ...details, penName: "  Lia Souza " }, { mode: "upload", format: "pdf" });
    assert.deepEqual(community.profiles, ["Lia Souza"]);
    assert.equal(community.saved.length, 1);
  });

  it("livro vai para a pasta de livros; publicar de novo atualiza a mesma obra", async () => {
    const community = new FakeCommunity(true, "w-old");
    await new StudioPublication(community, "book", source, async () => "public").publish(details, { mode: "upload", format: "epub" });
    assert.ok(community.uploads.every(upload => upload.folder === "publicBooks"));
    assert.equal(community.saved[0]!.id, "w-old");
    assert.deepEqual(community.submitted, [], "obra já publicada volta à revisão ao ser salva, como no formulário da Comunidade");
  });

  it("link colado: fechado é recusado; aberto ou não conferível segue para a moderação", async () => {
    const closed = new StudioPublication(new FakeCommunity(), "book", null, async () => "not-public");
    await assert.rejects(closed.publish(details, { mode: "link", url: "https://drive.google.com/file/d/ABCDEFGHIJ/view" }), (error: unknown) => error instanceof PublishProblemError && error.problem === "linkNotPublic");
    const community = new FakeCommunity();
    const unknown = await new StudioPublication(community, "comic", null, async () => "unknown").publish(details, { mode: "link", url: "https://drive.google.com/drive/folders/FOLDERabcdef", cover: "https://drive.google.com/file/d/CAPA_123456/view" });
    assert.equal(unknown.link, "unknown");
    assert.match(community.saved[0]!.coverUrl!, /thumbnail\?id=CAPA_123456/, "capa: a imagem indicada");
    assert.equal(community.saved[0]!.format, "folder"); assert.equal(community.saved[0]!.driveUrl, "https://drive.google.com/drive/folders/FOLDERabcdef");
    assert.equal(community.uploads.length, 0, "nada enviado ao Drive do autor");
    const file = new FakeCommunity();
    await new StudioPublication(file, "book", null, async () => "public").publish(details, { mode: "link", url: "https://drive.google.com/file/d/LIVRO_PDF_1/view" });
    assert.match(file.saved[0]!.coverUrl!, /thumbnail\?id=LIVRO_PDF_1/, "sem capa indicada: a primeira página do próprio arquivo");
  });
});

describe("Estúdio simples: interface e idiomas", () => {
  it("as quatro línguas têm todas as frases novas, preenchidas", () => {
    const keys = Object.keys(STUDIO_WEB_PT);
    for (const [name, table, bundle] of [["pt-PT", STUDIO_WEB_PT_PT, PT_PT], ["en", STUDIO_WEB_EN, EN_US], ["es", STUDIO_WEB_ES, ES]] as const) {
      assert.deepEqual(Object.keys(table).sort(), [...keys].sort(), name);
      for (const key of keys) assert.ok((bundle as Record<string, string>)[key]?.trim(), `${name}: ${key}`);
    }
    for (const key of keys) assert.ok((PT_BR as Record<string, string>)[key]?.trim(), key);
    // The same placeholders in every language.
    for (const key of keys) {
      const marks = (text: string): string => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort().join(",");
      for (const table of [STUDIO_WEB_PT_PT, STUDIO_WEB_EN, STUDIO_WEB_ES]) assert.equal(marks(table[key as keyof typeof table]), marks(STUDIO_WEB_PT[key as keyof typeof STUDIO_WEB_PT]), key);
    }
  });

  it("o Estúdio simples é só do Lumeo Web; o Android mantém o seu", () => {
    StudioUi.override = null;
    assert.equal(StudioUi.simple, true, "no navegador (e nos testes) é o simples");
    StudioUi.override = false; assert.equal(StudioUi.simple, false); StudioUi.override = null;
    assert.match(read("src/core/App.ts"), /Capacitor\.isNativePlatform\(\) \? null : \(\) => this\.community\(\)/);
    const editor = read("src/views/studio/StudioEditor.ts");
    assert.ok(editor.includes("if (StudioUi.simple) {"), "a barra simples só no modo simples");
    assert.ok(read("src/views/studio/visual/VisualEditorView.ts").includes("private readonly simple = StudioUi.simple;"));
  });

  it("nenhum login do Google para ler links: a chave vai só no cabeçalho, sem token", () => {
    const drive = read("src/studio/media/PublicDriveFiles.ts");
    assert.ok(!/Authorization|oauth|initTokenClient/i.test(drive.replace(/no Google sign-in/g, "")));
  });
});
