import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, it } from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { STUDIO_PT } from "../src/i18n/locales/studio";
import type { StorageAdapter } from "../src/services/StorageService";
import { BookProject, countWords } from "../src/studio/domain/BookProject";
import { ComicPageLayout, ComicProject } from "../src/studio/domain/ComicProject";
import { CbzWriter, EpubWriter } from "../src/studio/export/ArchiveWriters";
import { PdfWriter, pdfText } from "../src/studio/export/PdfWriter";
import { exportFileName, exportFormats } from "../src/studio/export/StudioExportService";
import { StudioImageImporter, StudioImageImportError, type ImageCodec } from "../src/studio/media/StudioImageImporter";
import { MemoryStudioImageStore } from "../src/studio/media/StudioImageStore";
import { StudioProjectRepository } from "../src/studio/persistence/StudioProjectRepository";
import { BookPaginator } from "../src/studio/render/BookPaginator";
import { COMIC_PAGE, fitRect, panelRects, wrapText } from "../src/studio/render/PageGeometry";

/* Estúdio Lumeo: the HQ and book editors' model, images, covers and exports (PDF, EPUB, CBZ), kept
 * apart from the library and with no AI service at all. docs/STUDIO.md describes it. */
class MemoryStorage implements StorageAdapter {
  public readonly values = new Map<string, string>();
  public async load<T>(key: string): Promise<T | null> { const value = this.values.get(key); return value === undefined ? null : JSON.parse(value) as T; }
  public async save<T>(key: string, value: T): Promise<void> { this.values.set(key, JSON.stringify(value)); }
  public async remove(key: string): Promise<void> { this.values.delete(key); }
}
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const filesUnder = (dir: string): string[] => readdirSync(dir).flatMap(name => { const path = `${dir}/${name}`; return statSync(path).isDirectory() ? filesUnder(path) : [path]; });
/** A tiny valid-looking JPEG (SOI ... EOI): the writers only carry the bytes. */
const jpeg = (fill: number) => ({ bytes: new Uint8Array([0xff, 0xd8, fill, fill, 0xff, 0xd9]), width: 1600, height: 2400 });

describe("Estúdio sem IA", () => {
  it("nenhuma chamada a APIs de IA pagas sobra no Estúdio", () => {
    const code = [...filesUnder("src/studio"), ...filesUnder("src/views/studio")].map(read).join("\n");
    assert.doesNotMatch(code, /api\.anthropic\.com|api\.openai\.com|x-api-key|chat\/completions|apiKey/i);
    assert.doesNotMatch(read("src/i18n/locales/studio.ts"), /"studio\.ai\./);
  });
});

describe("Estúdio: livros", () => {
  it("um livro tem sempre um capítulo, conta palavras e reordena capítulos", () => {
    const book = BookProject.create("Meu livro");
    assert.equal(book.isBlank(), true);
    book.editChapter(book.chapterAt(0).id, { title: "Início", body: "Era uma vez uma leitora." });
    assert.equal(book.wordCount, 5);
    assert.equal(countWords("  "), 0);
    const second = book.addChapter(); book.editChapter(second.id, { title: "Fim" });
    book.moveChapter(second.id, -1);
    assert.deepEqual(book.chapters.map(chapter => chapter.title), ["Fim", "Início"]);
    book.removeChapter(second.id); book.removeChapter(book.chapterAt(0).id);
    assert.equal(book.chapters.length, 1, "o último capítulo é esvaziado, nunca removido");
  });

  it("capa e nome do autor são salvos com o projeto; uma capa com imagem conta como conteúdo", () => {
    const book = BookProject.create("x");
    book.setAuthorName("  Ana Lume "); book.setCover({ imageId: "img-1", theme: "forest", showTitle: false });
    const again = BookProject.fromRecord(book.toRecord());
    assert.equal(again.authorName, "Ana Lume");
    assert.deepEqual(again.cover, { imageId: "img-1", theme: "forest", showTitle: false });
    assert.equal(again.isBlank(), false);
    assert.deepEqual(again.imageIds(), ["img-1"]);
  });

  it("paginação: cada capítulo começa em página nova e o texto quebra na largura", () => {
    const book = BookProject.create("x"), first = book.chapterAt(0);
    book.editChapter(first.id, { title: "Um", body: "palavra ".repeat(2000) });
    book.editChapter(book.addChapter().id, { title: "", body: "curto" });
    const measure = (text: string) => text.length * 18;
    const pages = new BookPaginator(measure, measure).paginate(book, index => `Capítulo ${index + 1}`);
    assert.ok(pages.length > 3);
    assert.equal(pages[0]?.lines[0]?.heading, true);
    const last = pages[pages.length - 1]!;
    assert.deepEqual(last.lines[0], { text: "Capítulo 2", heading: true }, "capítulo sem título recebe o nome padrão");
    assert.ok(pages.flatMap(page => page.lines).every(line => measure(line.text) <= 1240 - 260));
  });
});

describe("Estúdio: HQs", () => {
  it("imagens nos quadros; importar páginas inteiras troca a primeira página vazia", () => {
    const comic = ComicProject.create("Minha HQ");
    const added = comic.addImagePages(["a", "b", "c"]);
    assert.equal(comic.pages.length, 3, "a página vazia inicial dá lugar às importadas");
    assert.equal(added[0]?.layout, ComicPageLayout.SINGLE);
    assert.equal(added[0]?.panels[0]?.fit, "contain");
    comic.movePage(added[2]!.id, -1);
    assert.deepEqual(comic.pages.map(page => page.panels[0]?.imageId), ["a", "c", "b"]);
    comic.setCover({ imageId: "capa" });
    assert.deepEqual(comic.imageIds().sort(), ["a", "b", "c", "capa"]);
    const again = ComicProject.fromRecord(comic.toRecord());
    assert.deepEqual(again.pages.map(page => page.panels[0]?.imageId), ["a", "c", "b"]);
  });

  it("um layout menor guarda os quadros preenchidos (imagem conta)", () => {
    const comic = ComicProject.create("x"), page = comic.pageAt(0);
    comic.changeLayout(page.id, ComicPageLayout.GRID);
    comic.setPanelImage(page.panels[3]!, "arte");
    comic.changeLayout(page.id, ComicPageLayout.SINGLE);
    assert.deepEqual(page.panels.map(panel => panel.imageId), ["arte"]);
  });

  it("geometria das páginas: quadros dentro da margem, sem sobreposição", () => {
    for (const layout of ComicPageLayout.all) {
      const rects = panelRects(layout.id);
      assert.equal(rects.length, layout.panelCount, layout.id);
      for (const rect of rects) {
        assert.ok(rect.x >= COMIC_PAGE.margin - 0.01 && rect.y >= COMIC_PAGE.margin - 0.01);
        assert.ok(rect.x + rect.width <= COMIC_PAGE.width - COMIC_PAGE.margin + 0.01 && rect.y + rect.height <= COMIC_PAGE.height - COMIC_PAGE.margin + 0.01);
      }
      rects.forEach((a, i) => rects.slice(i + 1).forEach(b => assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${layout.id} sobrepõe`)));
    }
    const contain = fitRect({ width: 1000, height: 500 }, { x: 0, y: 0, width: 100, height: 100 }, "contain");
    assert.deepEqual([contain.width, contain.height, contain.y], [100, 50, 25]);
    assert.deepEqual(wrapText("aaaaaaaaaa", 4, text => text.length), ["aaaa", "aaaa", "aa"], "palavra longa é cortada, nunca passa da linha");
  });
});

describe("Estúdio: imagens importadas", () => {
  const codec = (width: number, height: number): ImageCodec & { shrunk: number } => {
    const value = { shrunk: 0, size: async () => ({ width, height }), shrink: async (blob: Blob, max: number) => { value.shrunk++; return { blob, width: max, height: Math.round(max * height / width) }; } };
    return value;
  };
  it("aceita JPEG/PNG/WebP e reduz imagens grandes", async () => {
    const store = new MemoryStudioImageStore();
    const small = codec(800, 1200), id = await new StudioImageImporter(store, small).import(new Blob([new Uint8Array(10)], { type: "image/jpeg" }));
    assert.equal(small.shrunk, 0);
    assert.deepEqual([store.images.get(id)?.width, store.images.get(id)?.height], [800, 1200]);
    const big = codec(6000, 9000); await new StudioImageImporter(store, big).import(new Blob([new Uint8Array(10)], { type: "image/png" }));
    assert.equal(big.shrunk, 1);
    await assert.rejects(new StudioImageImporter(store, small).import(new Blob(["<svg/>"], { type: "image/svg+xml" })), (error: StudioImageImportError) => error.code === "UNSUPPORTED_IMAGE");
  });
});

describe("Estúdio: exportação", () => {
  const info = { id: "123e4567-e89b-42d3-a456-426614174000", title: "A Torre", author: "Ana", language: "pt-BR", modified: "2026-11-29T10:00:00.123Z" };

  it("PDF: cabeçalho, uma página por imagem, tabela xref com deslocamentos corretos", () => {
    const pdf = new PdfWriter().write([{ jpeg: jpeg(1).bytes, width: 1600, height: 2400 }, { jpeg: jpeg(2).bytes, width: 1240, height: 1754 }], { title: "Ação!", author: "Ana" });
    const text = Buffer.from(pdf).toString("latin1");
    assert.ok(text.startsWith("%PDF-1.4\n"));
    assert.ok(text.trimEnd().endsWith("%%EOF"));
    assert.match(text, /\/Type \/Pages \/Count 2/);
    assert.equal((text.match(/\/Subtype \/Image/g) ?? []).length, 2);
    const xref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    assert.ok(text.slice(xref).startsWith("xref"));
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(match => Number(match[1]));
    offsets.forEach((offset, index) => assert.ok(text.slice(offset).startsWith(`${index + 1} 0 obj`), `objeto ${index + 1}`));
    assert.equal(pdfText("Ação"), "<FEFF004100E700E3006F>");
    assert.equal(pdfText("a(b)"), "(a\\(b\\))");
  });

  it("CBZ: páginas numeradas e ComicInfo.xml", () => {
    const files = unzipSync(new CbzWriter().write([jpeg(1), jpeg(2)], info));
    assert.deepEqual(Object.keys(files), ["0001.jpg", "0002.jpg", "ComicInfo.xml"]);
    assert.match(strFromU8(files["ComicInfo.xml"]!), /<Title>A Torre<\/Title>[\s\S]*<PageCount>2<\/PageCount>/);
  });

  it("EPUB: mimetype primeiro e sem compressão, capitulos em XHTML, capa marcada", () => {
    const bytes = new EpubWriter().book([{ title: "Um <primeiro>", body: "Linha 1\nLinha 2\n\nOutro parágrafo & fim" }], jpeg(3), info);
    // The first local file header names "mimetype" and is stored (method 0).
    assert.equal(strFromU8(bytes.subarray(30, 38)), "mimetype");
    assert.equal(bytes[8], 0);
    const files = unzipSync(bytes);
    assert.equal(strFromU8(files.mimetype!), "application/epub+zip");
    const opf = strFromU8(files["OEBPS/content.opf"]!);
    assert.match(opf, /properties="cover-image"/);
    assert.match(opf, /<meta property="dcterms:modified">2026-11-29T10:00:00Z<\/meta>/);
    const chapter = strFromU8(files["OEBPS/chapter-0001.xhtml"]!);
    assert.match(chapter, /<h1>Um &lt;primeiro&gt;<\/h1>/);
    assert.match(chapter, /<p>Linha 1<br\/>Linha 2<\/p>\n<p>Outro parágrafo &amp; fim<\/p>/);
    const comic = unzipSync(new EpubWriter().comic([jpeg(1), jpeg(2)], jpeg(3), info));
    assert.match(strFromU8(comic["OEBPS/content.opf"]!), /rendition:layout">pre-paginated/);
    assert.ok(comic["OEBPS/images/page-0002.jpg"]);
  });

  it("formatos por tipo e nomes de arquivo seguros", () => {
    assert.deepEqual(exportFormats(ComicProject.create("x")), ["pdf", "epub", "cbz"]);
    assert.deepEqual(exportFormats(BookProject.create("x")), ["pdf", "epub"]);
    assert.equal(exportFileName("Ação & Reação: parte 2/3", "pdf"), "Acao-Reacao-parte-2-3.pdf");
    assert.equal(exportFileName("???", "epub"), "lumeo.epub");
  });
});

describe("Estúdio: projetos guardados à parte da biblioteca", () => {
  it("salva, lista do mais recente, reabre e exclui", async () => {
    const storage = new MemoryStorage(), repository = new StudioProjectRepository(storage);
    const book = await repository.create("book", "Livro"), comic = await repository.create("comic", "HQ");
    await new Promise(resolve => setTimeout(resolve, 5));
    comic.rename("HQ nova"); await repository.save(comic);
    assert.deepEqual((await repository.list()).map(entry => entry.title), ["HQ nova", "Livro"]);
    assert.ok((await repository.get(comic.id)) instanceof ComicProject);
    await repository.delete(book.id);
    assert.deepEqual((await repository.list()).map(entry => entry.id), [comic.id]);
  });

  it("um registro estragado não derruba o Estúdio", async () => {
    const storage = new MemoryStorage(); storage.values.set("project:x", JSON.stringify({ schema: 9 }));
    assert.equal(await new StudioProjectRepository(storage).get("x"), null);
  });

  it("projetos e imagens ficam na conta e são apagados com ela", () => {
    const studio = read("src/studio/LumeoStudio.ts");
    assert.match(studio, /new StorageService\(`\$\{owner\}:studio`\)/);
    assert.match(studio, /studioImageDatabaseName\(owner\)/);
    assert.match(read("src/studio/media/StudioImageStore.ts"), /return `lumeo-studio-\$\{owner\}`/);
    assert.match(read("src/services/AccountDeletion.ts"), /await deleteDatabase\(`lumeo-studio-\$\{namespace\}`\)/);
    assert.match(read("src/services/AccountDeletion.ts"), /const prefix = `lumeo:\$\{namespace\}:`;/);
  });
});

describe("Estúdio: idiomas", () => {
  it("todas as chaves do Estúdio existem e estão traduzidas nos 4 idiomas", () => {
    for (const [name, catalog] of Object.entries({ "pt-BR": PT_BR, "pt-PT": PT_PT, "en-US": EN_US, es: ES })) {
      for (const key of Object.keys(STUDIO_PT) as (keyof typeof STUDIO_PT)[]) assert.ok(catalog[key]?.trim(), `${name} sem ${key}`);
    }
    assert.notEqual(EN_US["studio.hub.subtitle"], PT_BR["studio.hub.subtitle"]);
    assert.notEqual(PT_PT["studio.hub.subtitle"], PT_BR["studio.hub.subtitle"]);
  });
});
