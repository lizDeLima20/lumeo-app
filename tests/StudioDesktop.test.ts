import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";
import { unzipSync } from "fflate";
import { PreviewCommunityApi } from "../src/community/PreviewCommunityApi";
import { persistedPreviewCommunity } from "../src/community/PreviewCommunityStore";
import { comingSoon, previewFeatures } from "../src/features/ComingSoon";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { BookProject } from "../src/studio/domain/BookProject";
import { ComicProject } from "../src/studio/domain/ComicProject";
import { drawElement, FONT_STACKS, fontOf } from "../src/studio/visual/SceneRenderer";
import { placeOnPage, snapMove } from "../src/studio/visual/Snapping";
import { createElement, migrateProject, PAGE_HEIGHT, PAGE_WIDTH, readVisualDocument, templateFrames, type BalloonEl, type VisualDocument } from "../src/studio/visual/VisualDocument";
import { VisualEditorModel } from "../src/studio/visual/VisualEditorModel";
import { VisualStore } from "../src/studio/visual/VisualStore";
import type { StorageAdapter } from "../src/services/StorageService";

/* The Estúdio on a computer (the priority of the Lumeo Web) and the test preview: snapping and
 * alignment, templates, the balloon's tail, copy/paste, hidden layers, page reordering, the bundled
 * fonts, books with illustrated pages (PDF and EPUB), the editors loaded on demand, and what a
 * Vercel test preview opens (never the production site nor the Android app). */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
class Memory implements StorageAdapter {
  public readonly values = new Map<string, unknown>();
  public async load<T>(key: string) { return (this.values.get(key) as T | undefined) ?? null; }
  public async save<T>(key: string, value: T) { this.values.set(key, JSON.parse(JSON.stringify(value))); }
  public async remove(key: string) { this.values.delete(key); }
}
const comicDoc = (): VisualDocument => migrateProject(ComicProject.create("A Torre"), { untitled: "x" });

describe("Estúdio no computador: encaixe, alinhamento e modelos", () => {
  it("as bordas e o centro encaixam na página e nos outros elementos, com as guias", () => {
    const page = { width: PAGE_WIDTH, height: PAGE_HEIGHT };
    const centered = snapMove({ x: 296, y: 100, w: 400, h: 100 }, [], page, 8);
    assert.equal(centered.x, 300, "centro da página");
    assert.deepEqual(centered.guides, [{ orientation: "vertical", at: 500 }]);
    const edge = snapMove({ x: 5, y: PAGE_HEIGHT - 103, w: 200, h: 100 }, [], page, 8);
    assert.deepEqual([edge.x, edge.y], [0, PAGE_HEIGHT - 100], "borda esquerda e de baixo");
    const other = snapMove({ x: 703, y: 400, w: 100, h: 50 }, [{ x: 600, y: 900, w: 100, h: 60 }], page, 8);
    assert.equal(other.x, 700, "encosta na borda direita do outro elemento");
    const free = snapMove({ x: 123, y: 321, w: 50, h: 50 }, [], page, 8);
    assert.deepEqual([free.x, free.y, free.guides.length], [123, 321, 0], "longe de tudo: não mexe");
    assert.deepEqual(placeOnPage({ x: 10, y: 20, w: 200, h: 100 }, page, "hcenter"), { x: 400, y: 20 });
    assert.deepEqual(placeOnPage({ x: 10, y: 20, w: 200, h: 100 }, page, "bottom"), { x: 10, y: PAGE_HEIGHT - 100 });
  });

  it("alinhar à página, modelos de página, cauda do balão, ocultar camada e reordenar páginas, tudo com desfazer", () => {
    const model = new VisualEditorModel(comicDoc(), "pages");
    const text = model.add("text"), startX = text.x;
    model.place(text.id, "right");
    assert.equal(model.selected!.x, PAGE_WIDTH - text.w);
    model.undo(); assert.equal(model.page.elements[0]!.x, startX);
    model.applyTemplate("grid");
    assert.equal(model.page.elements.filter(item => item.type === "frame").length, 4);
    assert.equal(templateFrames("hero").length, 3);
    assert.ok(templateFrames("three-rows").every(frame => frame.x >= 0 && frame.x + frame.w <= PAGE_WIDTH && frame.y + frame.h <= PAGE_HEIGHT));
    const balloon = model.add("balloon") as BalloonEl, startTail = { ...balloon.tail! };
    model.setTail(balloon.id, { x: 0.9, y: 9 });
    assert.deepEqual((model.selected as BalloonEl).tail, { x: 0.9, y: 3 }, "a ponta pode sair do balão, com limite");
    model.undo(); assert.deepEqual((model.page.elements.at(-1) as BalloonEl).tail, startTail);
    model.toggleHidden(balloon.id);
    assert.equal(model.page.elements.at(-1)!.hidden, true);
    model.addPage(); model.add("shape"); model.addPage();
    assert.equal(model.document.pages.length, 3);
    const first = model.document.pages[0]!.id;
    model.movePageTo(0, 2);
    assert.equal(model.document.pages[2]!.id, first); assert.equal(model.pageIndex, 2);
    model.undo(); assert.equal(model.document.pages[0]!.id, first);
    model.movePageTo(0, 9); assert.equal(model.document.pages[0]!.id, first, "fora do intervalo: nada muda");
  });

  it("copiar e colar (também em outra página): um elemento novo, destravado, deslocado se cair em cima do original", () => {
    const model = new VisualEditorModel(comicDoc(), "pages");
    const shape = model.add("shape"); model.update(shape.id, { locked: true });
    const copy = JSON.parse(JSON.stringify(model.selected));
    const pasted = model.paste(copy);
    assert.notEqual(pasted.id, shape.id); assert.equal(pasted.locked, false); assert.equal(pasted.x, shape.x + 30);
    model.addPage(); const there = model.paste(copy);
    assert.equal(there.x, shape.x, "na outra página fica no mesmo lugar");
    assert.equal(model.page.elements.length, 1);
  });

  it("camada oculta não é desenhada nem exportada; continua no documento salvo", () => {
    const calls: string[] = [];
    const ctx = new Proxy({ measureText: (value: string) => ({ width: value.length * 10 }) } as Record<string, unknown>, {
      get: (target, key: string) => key in target ? target[key] : () => { calls.push(key); },
      set: (target, key: string, value) => { target[key] = value; return true; },
    }) as unknown as CanvasRenderingContext2D;
    drawElement(ctx, { ...createElement("shape"), hidden: true }, () => null);
    assert.deepEqual(calls, []);
    drawElement(ctx, createElement("shape"), () => null);
    assert.ok(calls.includes("fill"));
    const doc = comicDoc(); doc.pages.push({ id: "p", background: "#fff", elements: [{ ...createElement("text"), hidden: true }] });
    assert.equal(readVisualDocument(JSON.parse(JSON.stringify(doc)))!.pages[0]!.elements[0]!.hidden, true);
  });
});

describe("Fontes embutidas (SIL OFL), sem rede", () => {
  it("Comic Neue, Bangers e Courier Prime declaradas no app, versões fixas; o Bangers não ganha negrito falso", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
    for (const name of ["@fontsource/bangers", "@fontsource/comic-neue", "@fontsource/courier-prime"]) assert.match(pkg.dependencies[name] ?? "", /^\d+\.\d+\.\d+$/, name);
    const main = read("src/main.ts");
    for (const file of ["comic-neue/latin-400.css", "comic-neue/latin-700.css", "bangers/latin-400.css", "courier-prime/latin-400.css"]) assert.ok(main.includes(`@fontsource/${file}`), file);
    assert.match(FONT_STACKS.comic, /^'Comic Neue'/); assert.match(FONT_STACKS.display, /^Bangers/); assert.match(FONT_STACKS.mono, /^'Courier Prime'/);
    assert.match(fontOf({ font: "display", size: 40, color: "#000", align: "left", bold: true, italic: false, lineHeight: 1 }), /^400 40px Bangers/);
    assert.match(fontOf({ font: "comic", size: 30, color: "#000", align: "left", bold: true, italic: true, lineHeight: 1 }), /^italic 700 30px 'Comic Neue'/);
    for (const license of ["bangers", "comic-neue", "courier-prime"]) assert.match(read(`node_modules/@fontsource/${license}/LICENSE`), /SIL OPEN FONT LICENSE/i, license);
    assert.match(read("src/studio/visual/SceneRenderer.ts"), /await ensureFonts\(page\.elements\)/, "a exportação espera as fontes da página");
  });
});

describe("Livro com páginas ilustradas", () => {
  const jpeg = Uint8Array.from(Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64"));

  it("PDF: capa, páginas ilustradas e depois os capítulos em texto; EPUB com as ilustrações antes dos capítulos", async () => {
    const { StudioExportService } = await import("../src/studio/export/StudioExportService");
    const store = new VisualStore(new Memory());
    const book = BookProject.create("Livro ilustrado"); book.editChapter(book.chapterAt(0).id, { title: "Um", body: "Era uma vez." });
    const doc = migrateProject(book, { untitled: "x" });
    doc.pages.push({ id: "a", background: "#fff", elements: [createElement("shape")] }, { id: "b", background: "#fff", elements: [] }, { id: "c", background: "#fff", elements: [createElement("text")] });
    await store.save(doc);
    const image = { bytes: jpeg, width: 1, height: 1 };
    const scene = { page: async () => image, pages: async (value: VisualDocument) => value.pages.filter(page => page.elements.length).map(() => image) };
    const service = new StudioExportService({} as never, { untitled: "x", chapter: index => `Capítulo ${index + 1}`, language: "pt-BR" }, { store, scene: scene as never });
    const pdf = await PDFDocument.load((await service.export(book, "pdf")).bytes);
    assert.equal(pdf.getPageCount(), 1 + 2 + 1, "capa + 2 ilustradas (a vazia não entra) + 1 de capítulo");
    const epub = unzipSync((await service.export(book, "epub")).bytes);
    const opf = new TextDecoder().decode(epub["OEBPS/content.opf"]);
    assert.ok(epub["OEBPS/illustration-0001.xhtml"] && epub["OEBPS/illustration-0002.xhtml"] && !epub["OEBPS/illustration-0003.xhtml"]);
    assert.ok(opf.indexOf('idref="cover"') < opf.indexOf('idref="illustration-0001"') && opf.indexOf('idref="illustration-0002"') < opf.indexOf('idref="c0"'), "capa, ilustrações, capítulos");
    assert.doesNotMatch(opf, /pre-paginated/, "o livro continua com texto ajustável");
  });

  it("um livro sem páginas ilustradas exporta como antes", async () => {
    const { StudioExportService } = await import("../src/studio/export/StudioExportService");
    const store = new VisualStore(new Memory());
    const book = BookProject.create("Só texto"); book.editChapter(book.chapterAt(0).id, { title: "Um", body: "Texto." });
    await store.save(migrateProject(book, { untitled: "x" }));
    const image = { bytes: jpeg, width: 1, height: 1 };
    const service = new StudioExportService({} as never, { untitled: "x", chapter: index => `${index}`, language: "pt-BR" }, { store, scene: { page: async () => image, pages: async () => [] } as never });
    assert.equal((await PDFDocument.load((await service.export(book, "pdf")).bytes)).getPageCount(), 2);
  });

  it("o editor de livros alterna entre Texto e Páginas ilustradas no mesmo editor visual das HQs", () => {
    const source = read("src/views/studio/BookEditor.ts");
    assert.match(source, /private mode: "text" \| "pages" = "text"/);
    assert.match(source, /new VisualEditorModel\(document, "pages"\)/);
  });
});

describe("Editor no computador: carregamento, atalhos e telas", () => {
  it("os editores são carregados só ao abrir um projeto; Konva e pdf-lib depois ainda", () => {
    const view = read("src/views/studio/StudioView.ts");
    assert.doesNotMatch(view, /^import .*(BookEditor|ComicEditor)/m);
    assert.match(view, /import\("\.\/StudioEditors"\)/);
    assert.match(read("src/views/studio/visual/VisualEditorView.ts"), /await import\("konva"\)/);
  });

  it("atalhos de computador: zoom, copiar/recortar/colar, imagens arrastadas ou coladas, Ctrl+S; só o editor da frente responde", () => {
    const editor = read("src/views/studio/visual/VisualEditorView.ts");
    for (const pattern of [/addEventListener\("wheel"/, /addEventListener\("drop"/, /addEventListener\("paste", this\.pasted\)/, /key === "s"/, /key === "c" \|\| key === "x"/,
      /dialog\.contains\(this\.root\)/, /item\.draggable = true/, /altKey/]) assert.match(editor, pattern);
    assert.match(read("src/views/studio/StudioEditor.ts"), /addEventListener\("lumeo:studio-save", this\.saveNow\)/);
    assert.match(read("src/views/studio/StudioEditor.ts"), /removeEventListener\("lumeo:studio-save", this\.saveNow\)/);
  });

  it("textos novos nos 4 idiomas, sem ficar em português nas outras línguas", () => {
    const keys = ["studio.visual.font.display", "studio.visual.zoomIn", "studio.visual.zoomOut", "studio.visual.zoomFit", "studio.visual.place", "studio.visual.place.left", "studio.visual.place.hcenter",
      "studio.visual.place.right", "studio.visual.place.top", "studio.visual.place.vcenter", "studio.visual.place.bottom", "studio.visual.template", "studio.visual.templatePick", "studio.visual.hide",
      "studio.visual.show", "studio.visual.shortcuts", "studio.book.mode", "studio.book.modeText", "studio.book.modePages", "studio.book.pagesHelp", "community.preview.note"];
    for (const key of keys) {
      const values = [PT_BR, PT_PT, EN_US, ES].map(locale => (locale as Record<string, string>)[key]);
      assert.ok(values.every(value => typeof value === "string" && value.trim()), key);
      assert.notEqual(values[2], values[0], `${key}: inglês`); assert.notEqual(values[3], values[0], `${key}: espanhol`);
    }
    assert.match((EN_US as Record<string, string>)["studio.visual.zoomFit"]!, /\{percent\}/);
  });
});

describe("Prévia de teste na Vercel", () => {
  it("abre o Estúdio e a Comunidade só num build de prévia (ou npm run dev); nunca no site de produção nem no Android", () => {
    assert.equal(previewFeatures({ VITE_LUMEO_PREVIEW_FEATURES: "1" }, false), true);
    assert.equal(previewFeatures({ DEV: true }, false), true);
    assert.equal(previewFeatures({}, false), false, "produção: sem a variável");
    assert.equal(previewFeatures({ VITE_LUMEO_PREVIEW_FEATURES: "true" }, false), false, "só o valor exato");
    assert.equal(previewFeatures({ VITE_LUMEO_PREVIEW_FEATURES: "1" }, true), false, "Android: nunca, mesmo com a variável");
    assert.equal(comingSoon("studio", true), false); assert.equal(comingSoon("community", false), true);
    assert.equal(comingSoon("library", false), false);
    assert.equal(previewFeatures(undefined, false), false);
    // The variable is not in the project's Production environment: only the preview build passes it.
    assert.doesNotMatch(read("vercel.json"), /VITE_LUMEO_PREVIEW_FEATURES/);
  });

  it("a Comunidade de demonstração da prévia guarda tudo neste navegador e diz que é demonstração", async () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    const first = persistedPreviewCommunity(storage, "k");
    assert.equal((first as unknown as { demo: boolean }).demo, true);
    await first.saveProfile({ penName: "Autora Teste", bio: "", photoUrl: null });
    const draft = await first.saveWork({ kind: "book", title: "Uma obra", synopsis: "Uma sinopse com mais de vinte letras.", genre: "fantasia", language: "pt-BR", coverUrl: "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345&sz=w600",
      driveUrl: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view", format: "pdf", aiUsage: "none", aiNotes: "" });
    await first.submit(draft.id);
    await new Promise(resolve => setTimeout(resolve, 0));
    const again = persistedPreviewCommunity(storage, "k");
    const mine = await again.mine();
    assert.equal(mine[0]?.title, "Uma obra");
    assert.equal(mine[0]?.status, "pending", "na prévia também nada é publicado sem moderação");
    assert.equal((await again.feed({ scope: "new" })).works.length, 0, "fora do feed até um moderador aprovar");
    const broken = new PreviewCommunityApi(); broken.restore("{quebrado"); assert.equal((await broken.mine()).length, 0);
    assert.match(read("src/core/App.ts"), /previewFeatures\(\) \? \(await import\("\.\.\/community\/PreviewCommunityStore"\)\)\.persistedPreviewCommunity\(/);
    // The Comunidade's screens and the demonstration load only when used (not at the app's start).
    assert.doesNotMatch(read("src/core/App.ts"), /^import .*(CommunityView|MyWorksView|PreviewCommunityApi|PreviewCommunityStore)/m);
    assert.match(read("src/core/App.ts"), /import\("\.\.\/views\/community\/CommunityScreens"\)/);
    assert.match(read("src/views/community/CommunityView.ts"), /community\.preview\.note/);
  });
});
