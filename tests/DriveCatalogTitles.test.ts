import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import type { GoogleDriveLibraryEntry } from "../src/external/GoogleDriveLibraryRepository";
import { Book } from "../src/models/Book";
import { catalogDisplayTitle, retitledCatalogBooks, titleIsStorageName } from "../src/services/DriveCatalogTitles";
import { catalogTitle } from "../src/services/PersonalDriveCatalogSource";
import { PersonalDriveImporter } from "../src/services/PersonalDriveImporter";

/* Lumeo-prepared Drive collections (books/ + covers/ + catalog.json) keep their files as bk_<hash>.epub.
 * The Phoenix video showed those names on shelves, spines and the focused book: only the displayed title
 * is fixed here; ids, files, covers, cache and progress stay. */
const HASH = "9bfeb06c41d27e5a8f3b0c9d1e2f4a6b8c0d2e4f6a8b0c2d4e6f8a0b2c4d6e8f";
const entry = (over: Partial<GoogleDriveLibraryEntry> = {}): GoogleDriveLibraryEntry => ({ sourceId: "s1", fileId: "F1", name: `bk_${HASH}.epub`, mimeType: "application/epub+zip",
  genre: "Romance", thumbnailUrl: "", title: "Dom Casmurro", author: "Machado de Assis", fromCatalog: true, modifiedTime: "2026-11-01T10:00:00Z", ...over });
const book = (over: Partial<ConstructorParameters<typeof Book>[0]> = {}) => new Book({ id: "b1", title: `bk ${HASH}`, author: "", genreId: "g1", cover: "data:image/jpeg;base64,CAPA",
  fileType: "epub", fileName: `bk_${HASH}.epub`, fileSize: 1000, mimeType: "application/epub+zip", readingStatus: "reading", progressPercent: 42, currentLocation: "epubcfi(/6/8)",
  catalogBookId: "drive:F1", sourceVersion: "2026-11-01T10:00:00Z", ...over });

it("o nome exibido é o título do catalog.json; sem título, um nome legível do arquivo; nunca o bk_<hash>", () => {
  assert.equal(catalogDisplayTitle(entry()), "Dom Casmurro");
  assert.equal(catalogDisplayTitle(entry({ title: `bk_${HASH}` })), undefined, "sem título nem nome legível: nada a inventar");
  assert.equal(catalogDisplayTitle(entry({ title: undefined, name: "Memorias_Postumas_de_Bras_Cubas.epub" })), "Memorias Postumas de Bras Cubas");
  assert.equal(catalogDisplayTitle(entry({ title: "1b95f813d4e04939c1d5dfc0e3439890", name: "Alegorias da Maldição.epub" })), "Alegorias da Maldição");
  // The record without a usable title, read from catalog.json: the readable file name comes before the code.
  assert.equal(catalogTitle({ title: "1b95f813d4e04939c1d5dfc0e3439890" }, "O_Alienista.epub"), "O Alienista");
  assert.equal(catalogTitle({ title: "Dom Casmurro" }, `bk_${HASH}.epub`), "Dom Casmurro");
});

it("coleções comuns do Drive (Marvel e outras HQs, sem catalog.json) não mudam", () => {
  assert.equal(catalogDisplayTitle(entry({ fromCatalog: undefined, title: undefined, name: "Homem-Aranha 001.cbz" })), undefined);
  const marvel = book({ id: "m1", title: "Homem-Aranha 001", fileName: "Homem-Aranha 001.cbz", fileType: "cbz", catalogBookId: "drive:M1" });
  assert.deepEqual(retitledCatalogBooks([marvel], [entry({ fileId: "M1", fromCatalog: undefined, name: "Homem-Aranha 001.cbz", title: undefined })]), []);
});

it("só o título muda: id, arquivo, capa, progresso, vínculo drive:<id> e versão continuam", () => {
  const [fixed] = retitledCatalogBooks([book()], [entry()]);
  assert.equal(fixed!.title, "Dom Casmurro");
  const before = book();
  for (const key of ["id", "fileName", "fileType", "cover", "progressPercent", "currentLocation", "catalogBookId", "sourceVersion", "genreId", "author", "readingStatus"] as const) assert.deepEqual(fixed![key], before[key], key);
});

it("um título escolhido pela pessoa nunca é trocado; só nomes de arquivo e códigos", () => {
  assert.deepEqual(retitledCatalogBooks([book({ title: "Meu Dom Casmurro anotado" })], [entry()]), []);
  assert.equal(titleIsStorageName(`bk ${HASH}`, `bk_${HASH}.epub`), true);
  assert.equal(titleIsStorageName(`bk_${HASH}`, `bk_${HASH}.epub`), true);
  assert.equal(titleIsStorageName(`bk_${HASH}.epub`, `bk_${HASH}.epub`), true);
  assert.equal(titleIsStorageName("bk 9bfeb06", "bk_9bfeb06.epub"), true);
  assert.equal(titleIsStorageName("Dom Casmurro", `bk_${HASH}.epub`), false);
  assert.deepEqual(retitledCatalogBooks([book({ title: "Dom Casmurro" })], [entry()]), [], "já certo: nada a salvar");
});

function importer(saved: { metadata?: { title: string }; books: Book[] }, stored: Book[] = []) {
  const drive = { prepare: async () => undefined, authorized: true, download: async (file: { name: string }) => new File(["%PDF-1.4\n%%EOF"], file.name, { type: "application/pdf" }) };
  const imports = { save: async (_imported: unknown, metadata: { title: string }) => { saved.metadata = metadata; return book({ title: metadata.title }); } };
  const books = { getAll: async () => stored, save: async (value: Book) => { saved.books.push(value); } };
  const genres = { getAll: async () => [], save: async () => undefined };
  return new PersonalDriveImporter(drive as never, imports as never, books as never, genres as never, { fromBookFile: async () => "cover" } as never);
}

it("baixar um livro do catálogo salva o título do catalog.json, não o nome do arquivo", async () => {
  const saved: { metadata?: { title: string }; books: Book[] } = { books: [] };
  const file = { id: "F1", name: `bk_${HASH}.pdf`, mimeType: "application/pdf", modifiedTime: "2026-11-02T10:00:00Z" };
  await importer(saved).importListedFile(file, "Romance", new AbortController().signal, "book", () => undefined, null, catalogDisplayTitle(entry())).catch(() => undefined);
  assert.equal(saved.metadata?.title, "Dom Casmurro");
  // Ordinary folders pass no title: the file's own name, as before.
  const plain: { metadata?: { title: string }; books: Book[] } = { books: [] };
  await importer(plain).importListedFile({ ...file, name: "Volume 1.pdf" }, "HQs", new AbortController().signal, "book", () => undefined, null, undefined).catch(() => undefined);
  assert.equal(plain.metadata?.title, "Volume 1");
});

it("livro já baixado com bk_: o mesmo download, ou a chegada do catálogo, troca só o título", async () => {
  const saved: { metadata?: { title: string }; books: Book[] } = { books: [] };
  const old = book();
  const again = await importer(saved, [old]).importListedFile({ id: "F1", name: `bk_${HASH}.epub`, mimeType: "application/epub+zip", modifiedTime: old.sourceVersion }, "Romance",
    new AbortController().signal, "book", () => undefined, null, "Dom Casmurro");
  assert.equal(again.title, "Dom Casmurro"); assert.equal(again.id, old.id); assert.equal(saved.metadata, undefined, "nada é baixado de novo");
  const later: { metadata?: { title: string }; books: Book[] } = { books: [] };
  const retitled = await importer(later, [old, book({ id: "b2", title: "Outro", catalogBookId: "drive:F9" })]).retitleCatalogBooks([entry()]);
  assert.deepEqual(retitled.map(value => [value.id, value.title]), [["b1", "Dom Casmurro"]]);
  assert.deepEqual(later.books.map(value => value.title), ["Dom Casmurro"]);
});

it("a abertura do app corrige antes de desenhar as estantes, e a tela do Drive ao carregar o catálogo, sem reconstruir", () => {
  const app = readFileSync("src/core/App.ts", "utf8"), view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
  assert.match(app, /await this\.organizeDriveShelves\(\)[^\n]*\n[^\n]*\n\s*await this\.retitleDriveCatalogBooks\(\)/);
  assert.match(app, /this\.state\.library\.replaceBooks\(this\.state\.books\.map\(item => byId\.get\(item\.id\) \?\? item\)\);/);
  assert.match(view, /then\(known => this\.importer\.retitleCatalogBooks\(known\)\)\.then\(books => books\.forEach\(book => this\.reclassified\(book\)\)\)/);
  assert.match(view, /, shelf, catalogDisplayTitle\(entry\)\);/);
  assert.match(view, /function bookLabel\(entry: GoogleDriveLibraryEntry\): string \{ return catalogDisplayTitle\(entry\) \?\? cleanText\(entry\.title\) \?\? stripExtension\(entry\.name\); \}/);
});
