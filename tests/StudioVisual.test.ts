import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";
import { BookProject } from "../src/studio/domain/BookProject";
import { ComicPageLayout, ComicProject } from "../src/studio/domain/ComicProject";
import { BOOK_PDF, BookPdfWriter } from "../src/studio/export/BookPdfWriter";
import { migrateProject, PAGE_HEIGHT, PAGE_WIDTH, readVisualDocument, visualImageIds, type VisualDocument } from "../src/studio/visual/VisualDocument";
import { VisualEditorModel } from "../src/studio/visual/VisualEditorModel";
import { VisualStore } from "../src/studio/visual/VisualStore";
import type { StorageAdapter } from "../src/services/StorageService";

/* Step 4: the visual Estúdio (Konva, pdf-lib). Here the parts that need no browser: the document,
 * the migration of existing projects, the editor's changes with undo/redo, and the text PDF. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
class Memory implements StorageAdapter {
  public readonly values = new Map<string, unknown>();
  public async load<T>(key: string) { return (this.values.get(key) as T | undefined) ?? null; }
  public async save<T>(key: string, value: T) { this.values.set(key, JSON.parse(JSON.stringify(value))); }
  public async remove(key: string) { this.values.delete(key); }
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, isEvalSupported: false }), doc = await task.promise;
  let text = "";
  for (let index = 1; index <= doc.numPages; index++) text += (await (await doc.getPage(index)).getTextContent()).items.map(item => ("str" in item ? item.str : "")).join(" ") + "\n";
  await task.destroy();
  return text;
}

describe("Estúdio visual: o documento", () => {
  it("projetos antigos viram páginas editáveis sem perder nada (quadros, imagens, balões, capa)", () => {
    const comic = ComicProject.create("A Torre"); comic.setAuthorName("Ana Lume"); comic.setCover({ imageId: "capa", theme: "forest", showTitle: true });
    const page = comic.pageAt(0); comic.changeLayout(page.id, ComicPageLayout.HERO);
    comic.setPanelImage(page.panels[0]!, "arte-1"); comic.addBalloon(page.panels[0]!).body = "Espera!"; comic.addBalloon(page.panels[1]!, "caption").body = "Ano 2099.";
    comic.addImagePages(["pagina-inteira"]);
    const doc = migrateProject(comic, { untitled: "Sem título" });
    assert.equal(doc.schema, 2); assert.equal(doc.width, PAGE_WIDTH); assert.equal(doc.height, PAGE_HEIGHT);
    assert.equal(doc.pages.length, 2);
    const first = doc.pages[0]!;
    assert.equal(first.elements.filter(element => element.type === "frame").length, 3);
    assert.deepEqual(first.elements.filter(element => element.type === "balloon").map(element => element.type === "balloon" && [element.style, element.text]), [["speech", "Espera!"], ["caption", "Ano 2099."]]);
    assert.equal(doc.pages[1]!.elements[0]!.type, "image", "página inteira continua imagem, sem quadro");
    assert.deepEqual(doc.cover.elements.map(element => element.name), ["cover-image", "title", "author"]);
    assert.deepEqual(visualImageIds(doc).sort(), ["arte-1", "capa", "pagina-inteira"]);
    assert.equal(migrateProject(BookProject.create("Livro"), { untitled: "x" }).pages.length, 0, "livro de texto: só a capa visual");
  });

  it("um documento estragado no armazenamento não derruba o editor", () => {
    assert.equal(readVisualDocument({ schema: 1 }), null);
    const doc = readVisualDocument({ schema: 2, projectId: "p", cover: { id: "c", elements: [{ id: "e", type: "virus" }, { id: "t", type: "text", text: "ok" }] }, pages: [] });
    assert.deepEqual(doc?.cover.elements.map(element => element.id), ["t"]);
  });

  it("o documento fica guardado ao lado do projeto e é criado na primeira abertura", async () => {
    const memory = new Memory(), store = new VisualStore(memory), comic = ComicProject.create("x");
    assert.equal(await store.find(comic.id), null);
    const doc = await store.load(comic, { untitled: "x" });
    await store.save(doc);
    assert.ok(memory.values.has(`visual:${comic.id}`));
    assert.equal((await store.find(comic.id))?.projectId, comic.id);
  });
});

describe("Estúdio visual: o editor (sem navegador)", () => {
  const fresh = (): VisualEditorModel => new VisualEditorModel(migrateProject(ComicProject.create("x"), { untitled: "x" }), "pages");

  it("texto, imagem, quadro, balão e forma; mover e redimensionar; desfazer e refazer", () => {
    const model = fresh();
    const text = model.add("text"); model.add("frame"); model.add("balloon"); model.add("shape"); model.add("image", "img-1");
    assert.equal(model.page.elements.length, 5);
    const startX = text.x; // the model changes elements in place: keep the value before
    model.update(text.id, { x: 10, y: 20, w: 5 });
    assert.equal(model.page.elements[0]!.w, 10, "tamanho mínimo");
    model.undo(); assert.equal(model.page.elements[0]!.x, startX);
    model.redo(); assert.equal(model.page.elements[0]!.x, 10);
    for (let i = 0; i < 6; i++) model.undo();
    assert.equal(model.page.elements.length, 0); assert.equal(model.canUndo, false);
  });

  it("arrastar e digitar viram um passo só de desfazer", () => {
    const model = fresh(), element = model.add("text"), startX = element.x;
    for (let x = 0; x < 50; x++) model.update(element.id, { x }, "drag");
    for (const letter of "Olá") model.update(element.id, { text: (model.selected as { text: string }).text + letter } as never, "type");
    model.undo(); assert.equal((model.selected as { text: string }).text, "");
    model.undo(); assert.equal(model.page.elements[0]!.x, startX);
  });

  it("camadas, duplicar, apagar, travar e páginas (nova, duplicada, mover, apagar)", () => {
    const model = fresh(), a = model.add("shape"), b = model.add("shape");
    model.arrange(b.id, "back"); assert.deepEqual(model.page.elements.map(item => item.id), [b.id, a.id]);
    model.duplicate(a.id); assert.equal(model.page.elements.length, 3);
    model.update(a.id, { locked: true }); model.update(a.id, { x: 999 }); assert.notEqual(model.page.elements.find(item => item.id === a.id)!.x, 999, "travado não move");
    model.remove(b.id); assert.equal(model.page.elements.length, 2);
    model.addPage(true); assert.equal(model.pages.length, 2); assert.notEqual(model.pages[1]!.elements[0]!.id, model.pages[0]!.elements[0]!.id);
    model.movePage(-1); assert.equal(model.pageIndex, 0);
    model.removePage(); model.removePage(); assert.equal(model.pages.length, 1, "nunca sem página");
  });

  it("modo capa: só a capa, sem mexer nas páginas", () => {
    const model = new VisualEditorModel(migrateProject(BookProject.create("Livro"), { untitled: "x" }), "cover");
    model.addPage(); model.add("text");
    assert.equal(model.pages.length, 1); assert.equal(model.document.pages.length, 0);
    assert.equal(model.document.cover.elements.at(-1)!.type, "text");
  });

  it("o histórico tem teto (memória do aparelho)", () => {
    const model = fresh(), element = model.add("shape");
    for (let i = 0; i < VisualEditorModel.HISTORY + 50; i++) model.update(element.id, { x: i });
    let steps = 0; while (model.canUndo) { model.undo(); steps++; }
    assert.equal(steps, VisualEditorModel.HISTORY);
  });
});

describe("PDF de livro com texto de verdade (pdf-lib)", () => {
  it("capítulos em página nova, texto selecionável, acentos, metadados; caractere sem fonte vira '?'", async () => {
    const bytes = await new BookPdfWriter().write([
      { title: "Capítulo 1 — Ação", body: "Era uma vez… “Olá”, disse ¿ñ? 😀\n\n" + "palavra ".repeat(900) },
      { title: "Fim", body: "Acabou." },
    ], null, { title: "A Torre", author: "Ana Lume", language: "pt-BR" });
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getTitle(), "A Torre"); assert.equal(doc.getAuthor(), "Ana Lume");
    assert.ok(doc.getPageCount() >= 4);
    assert.deepEqual(doc.getPage(0).getSize(), { width: BOOK_PDF.width, height: BOOK_PDF.height });
    const text = await pdfText(bytes);
    assert.match(text, /Capítulo 1 — Ação/);
    assert.match(text, /Era uma vez… “Olá”, disse ¿ñ\? \?/, "texto extraível (selecionável), emoji trocado por '?'");
    assert.match(text, /Acabou\./);
    assert.ok(bytes.length < 200_000, `leve: ${bytes.length} bytes`);
  });

  it("dependências fixas e carregadas sob demanda no Estúdio", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
    assert.equal(pkg.dependencies.konva, "10.9.1"); assert.equal(pkg.dependencies["pdf-lib"], "1.17.1");
  });
});

describe("Exportação a partir do documento visual", () => {
  /** A 2D context that records what is drawn (enough for drawElement; no browser). */
  const recorder = () => {
    const calls: string[] = [];
    const ctx = new Proxy({ measureText: (text: string) => ({ width: text.length * 10 }) } as Record<string, unknown>, {
      get: (target, key: string) => key in target ? target[key] : (...args: unknown[]) => { calls.push(`${key}${key === "fillText" ? `:${String(args[0])}` : ""}`); },
      set: (target, key: string, value) => { target[key] = value; return true; },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
  };

  it("drawElement: quadro recorta a imagem e desenha a borda; balão desenha cauda e texto; imagem ausente não quebra", async () => {
    const { drawElement } = await import("../src/studio/visual/SceneRenderer");
    const { createElement } = await import("../src/studio/visual/VisualDocument");
    const frame = { ...createElement("frame", undefined, "img"), rotation: 15 };
    const { ctx, calls } = recorder();
    drawElement(ctx, frame, () => ({ width: 100, height: 50 }) as unknown as ImageBitmap);
    assert.ok(calls.includes("clip") && calls.includes("drawImage") && calls.includes("strokeRect") && calls.includes("rotate"));
    const balloon = { ...createElement("balloon"), text: "Espera!" } as ReturnType<typeof createElement>;
    const second = recorder(); drawElement(second.ctx, balloon, () => null);
    assert.ok(second.calls.includes("fillText:Espera!"));
    assert.ok(second.calls.filter(call => call === "lineTo").length >= 2, "a cauda");
    const missing = recorder(); drawElement(missing.ctx, createElement("image", undefined, "sumiu"), () => null);
    assert.ok(missing.calls.includes("fillRect"));
  });

  it("com documento visual: exporta as páginas e a capa dele; o PDF de livro sai em texto", async () => {
    const { StudioExportService } = await import("../src/studio/export/StudioExportService");
    const memory = new Memory(), store = new VisualStore(memory);
    const comic = ComicProject.create("A Torre"); comic.addImagePages(["a"]);
    const doc = migrateProject(comic, { untitled: "x" }); doc.pages.push({ id: "p2", background: "#fff", elements: [] }); await store.save(doc);
    const jpeg = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 1600, height: 2400 };
    const drawn: string[] = [];
    const scene = { page: async (page: { id: string }) => { drawn.push(page.id); return jpeg; }, pages: async (value: typeof doc) => value.pages.filter(page => page.elements.length).map(() => jpeg) };
    const old = { cover: async () => { throw new Error("o renderizador antigo não deveria ser usado"); }, comicPage: async () => { throw new Error("idem"); } };
    const service = new StudioExportService(old as never, { untitled: "x", chapter: index => `Capítulo ${index + 1}`, language: "pt-BR" }, { store, scene: scene as never });
    const cbz = await service.export(comic, "cbz");
    const { unzipSync } = await import("fflate");
    assert.deepEqual(Object.keys(unzipSync(cbz.bytes)).filter(name => name.endsWith(".jpg")), ["0001.jpg", "0002.jpg"], "capa + 1 página (a vazia não entra)");
    assert.equal(drawn[0], doc.cover.id);
    // A book with a visual cover: the cover comes from it, the chapters are real text in the PDF.
    const book = BookProject.create("Livro"); book.editChapter(book.chapterAt(0).id, { title: "Um", body: "Texto do livro." });
    await store.save(migrateProject(book, { untitled: "x" }));
    const realJpeg = { ...jpeg, bytes: Uint8Array.from(Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64")), width: 1, height: 1 };
    const pdf = await new StudioExportService(old as never, { untitled: "x", chapter: index => `Capítulo ${index + 1}`, language: "pt-BR" }, { store, scene: { ...scene, page: async () => realJpeg } as never }).export(book, "pdf");
    assert.match(await pdfText(pdf.bytes), /Texto do livro\./);
    assert.equal(pdf.mimeType, "application/pdf");
  });
});
