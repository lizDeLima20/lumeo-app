import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { driveShelfFor, driveShelfPath, pendingDriveShelfMoves, shelfForDriveFolder } from "../src/services/DriveShelves";
import type { GoogleDriveLibraryEntry, GoogleDriveLibrarySource } from "../src/external/GoogleDriveLibraryRepository";
import { Genre } from "../src/models/Genre";
import { Book } from "../src/models/Book";
import { GenreRepository } from "../src/repositories/GenreRepository";
import { ComicShelfGrouping } from "../src/reader/comic/ComicCollectionTrail";

const source: GoogleDriveLibrarySource = { id: "src", userId: "personal", name: "Comics HQs", driveName: "Comics HQs", folderUrl: "https://drive.google.com/drive/folders/ROOT", folderId: "ROOT", contentType: "comic", createdAt: "", updatedAt: "" };
const entry = (fileId: string, path: Array<{ id: string; name: string }>, extra: Partial<GoogleDriveLibraryEntry> = {}): GoogleDriveLibraryEntry => ({
  sourceId: "src", fileId, name: `${fileId}.cbr`, mimeType: "application/x-cbr", genre: "Comics HQs", thumbnailUrl: "", contentType: "comic",
  parentFolderId: path.at(-1)?.id ?? "ROOT", folderPath: path, collectionPath: path.map(step => step.name), ...extra });
const book = (id: string, genreId: string, extra: Partial<ConstructorParameters<typeof Book>[0]> = {}): Book => new Book({ id, title: id, author: "", genreId, cover: "", fileType: "cbr", fileName: `${id}.cbr`, fileSize: 1, mimeType: "application/x-cbr", readingStatus: "unread", contentType: "comic", ...extra });
function memoryGenres(initial: Genre[] = []) {
  const rows = new Map(initial.map(genre => [genre.id, genre]));
  return { rows, getAll: async () => [...rows.values()], save: async (genre: Genre) => { rows.set(genre.id, genre); } };
}

describe("estantes pelas pastas do Google Drive", () => {
  it("cada pasta logo abaixo do link é uma estante; subpastas são fileiras dela; o caminho fica no livro", () => {
    const deep = driveShelfFor(entry("x", [{ id: "MARVEL", name: "Marvel" }, { id: "XMEN", name: "X-Men" }, { id: "V1", name: "Volume 1" }]), source)!;
    assert.equal(deep.folderId, "MARVEL"); assert.equal(deep.name, "Marvel");
    assert.deepEqual(deep.trail.map(step => step.id), ["ROOT", "MARVEL", "XMEN", "V1"]);
    assert.deepEqual(JSON.parse(driveShelfPath(deep)).map((step: { name: string }) => step.name), ["Comics HQs", "Marvel", "X-Men", "Volume 1"]);
    const top = driveShelfFor(entry("y", [{ id: "DC", name: "DC" }]), source)!;
    assert.deepEqual([top.folderId, top.name], ["DC", "DC"]);
  });

  it("um link só com arquivos na pasta principal usa essa pasta como estante", () => {
    const root = driveShelfFor(entry("z", []), source)!;
    assert.deepEqual([root.folderId, root.name], ["ROOT", "Comics HQs"]);
  });

  it("catálogo do Lumeo (books/, covers/, catalog.json) não é reorganizado", () => {
    assert.equal(driveShelfFor(entry("c", [{ id: "F", name: "Ficção" }], { fromCatalog: true }), source), null);
    assert.equal(driveShelfFor(entry("d", [], { coverDriveFileId: "cover" }), source), null, "entradas de catálogo salvas antes da marcação");
  });

  it("a estante é achada pelo ID da pasta, mesmo depois de renomeada; pastas com o mesmo nome não se misturam", async () => {
    const genres = memoryGenres();
    const target = driveShelfFor(entry("a", [{ id: "MARVEL", name: "Marvel" }]), source)!;
    const first = await shelfForDriveFolder(genres, target, []);
    assert.equal(first.driveFolderId, "MARVEL"); assert.equal(first.name, "Marvel");
    await genres.save(first.renamed("Minhas Marvel"));
    const again = await shelfForDriveFolder(genres, target, []);
    assert.equal(again.id, first.id, "renomear não cria outra estante"); assert.equal(again.name, "Minhas Marvel");
    const other = await shelfForDriveFolder(genres, { folderId: "OUTRA", name: "Minhas Marvel", trail: [] }, []);
    assert.notEqual(other.id, first.id, "outra pasta é outra estante, mesmo com o mesmo nome");
    assert.equal(genres.rows.size, 2);
  });

  it("a estante antiga do link inteiro é reaproveitada; uma estante da pessoa com outros livros nunca", async () => {
    const legacy = new Genre("legacy", "Comics HQs"), mine = new Genre("mine", "Marvel");
    const genres = memoryGenres([legacy, mine]);
    const books = [book("hq", "legacy", { catalogBookId: "drive:hq" }), book("local", "mine")];
    const root = await shelfForDriveFolder(genres, driveShelfFor(entry("hq", []), source)!, books);
    assert.equal(root.id, "legacy"); assert.equal(root.driveFolderId, "ROOT");
    const marvel = await shelfForDriveFolder(genres, driveShelfFor(entry("m", [{ id: "MARVEL", name: "Marvel" }]), source)!, books);
    assert.notEqual(marvel.id, "mine");
  });

  it("downloads antigos saem da estante do link para a estante da sua pasta; o que a pessoa moveu fica", () => {
    const legacy = new Genre("legacy", "Comics HQs"), mine = new Genre("mine", "Favoritas"), linked = new Genre("dc", "DC", new Date(), false, "DC");
    const entries = [entry("a", [{ id: "MARVEL", name: "Marvel" }]), entry("b", [{ id: "DC", name: "DC" }]), entry("c", [{ id: "DC", name: "DC" }]), entry("cat", [], { fromCatalog: true, genre: "Comics HQs" })];
    const books = [book("A", "legacy", { catalogBookId: "drive:a" }), book("B", "mine", { catalogBookId: "drive:b" }), book("C", "dc", { catalogBookId: "drive:c" }),
      book("CAT", "legacy", { catalogBookId: "drive:cat" }), book("L", "legacy")];
    const moves = pendingDriveShelfMoves(books, [legacy, mine, linked], [source], entries);
    assert.deepEqual(moves.map(move => [move.book.id, move.target.folderId]), [["A", "MARVEL"]]);
  });

  it("na estante de uma pasta, as fileiras são as subpastas; HQs soltas ficam na fileira com o nome da estante", () => {
    const trail = (steps: Array<[string, string]>) => JSON.stringify(steps.map(([id, name]) => ({ id, name })));
    const books = [book("x1", "g", { collectionPath: trail([["ROOT", "Comics HQs"], ["MARVEL", "Marvel"], ["XMEN", "X-Men"]]) }),
      book("s1", "g", { collectionPath: trail([["ROOT", "Comics HQs"], ["MARVEL", "Marvel"], ["SPIDER", "Homem-Aranha"]]) }),
      book("solta", "g", { collectionPath: trail([["ROOT", "Comics HQs"], ["MARVEL", "Marvel"]]) })];
    const rows = new ComicShelfGrouping().rows(books, "MARVEL", "Marvel");
    assert.deepEqual(rows.map(row => [row.title, row.books.map(item => item.id)]), [["Homem-Aranha", ["s1"]], ["Marvel", ["solta"]], ["X-Men", ["x1"]]]);
    assert.deepEqual(new ComicShelfGrouping().rows(books).map(row => row.title), ["Marvel"], "estantes sem pasta: agrupamento de antes");
  });

  it("o vínculo com a pasta é salvo e volta ao abrir o app; renomear mantém o vínculo", async () => {
    const stored = new Map<string, unknown>();
    const database = { request: async (_store: string, _mode: string, run: (store: { put(value: { id: string }): void }) => void) => { run({ put: value => { stored.set(value.id, value); } }); }, getAll: async () => [...stored.values()] };
    const repository = new GenreRepository(database as never);
    await repository.save(new Genre("g", "Marvel", new Date("2026-10-26T00:00:00Z"), false, "MARVEL").renamed("Minha Marvel"));
    const [loaded] = await repository.getAll();
    assert.deepEqual([loaded!.name, loaded!.driveFolderId], ["Minha Marvel", "MARVEL"]);
  });

  it("download, migração e renomear estão ligados no app", () => {
    const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8"), importer = readFileSync("src/services/PersonalDriveImporter.ts", "utf8"), app = readFileSync("src/core/App.ts", "utf8");
    assert.match(view, /shelf = source \? driveShelfFor\(entry, source\) : null;/);
    assert.match(importer, /const genre = shelf \? await shelfForDriveFolder\(this\.genres, shelf, await this\.books\.getAll\(\)\) : await this\.genre\(genreName\);/);
    assert.match(app, /await this\.organizeDriveShelves\(\)/);
    assert.match(app, /\(genreId, name\) => this\.renameGenre\(genreId, name\)/);
    assert.match(app, /if \(this\.router\.currentRoute === "library" \|\| this\.router\.currentRoute === "genre"\) this\.router\.refresh\(\);/, "a biblioteca mostra o nome novo na hora");
    assert.match(app, /if \(genres\.some\(\(genre\) => genre\.id === item\.id\)\) continue;/, "preferências da conta não regravam estantes locais (o vínculo fica)");
    assert.match(readFileSync("src/components/GenreShelf.ts", "utf8"), /bindShelfRename\(heading, this\.genre, this\.onRename\)/);
    assert.match(readFileSync("src/components/ComicGenreShelf.ts", "utf8"), /bindShelfRename\(heading, this\.genre, this\.onRename\)/);
  });
});
