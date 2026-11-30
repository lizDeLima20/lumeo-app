import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectionIdOf, collectionsFromDrive, folderCollectionId, type AudiobookCollection } from "../src/audiobooks/AudiobookLibrary";

/* Every Drive folder is its own LP, with only the audio directly in it; its subfolders are LPs one
 * level to the right, at any depth, and tracks of different folders never mix. */
const source = (id: string, name: string) => ({ id, userId: "personal", name, driveName: name, folderUrl: `https://drive.google.com/drive/folders/${id}`, folderId: id, contentType: "audiobook" as const, createdAt: "x", updatedAt: "x" });
let n = 0;
const mp3 = (sourceId: string, name: string, path: Array<[string, string]> = []) => ({ sourceId, fileId: `f${++n}`, name, mimeType: "audio/mpeg", size: "1000", genre: "Audiolivros", contentType: "audiobook" as const,
  folderPath: path.map(([id, title]) => ({ id, name: title })), collectionPath: path.map(([, title]) => title) });
const byId = (all: AudiobookCollection[]) => new Map(all.map(value => [value.id, value]));
const titles = (node: AudiobookCollection | undefined) => node?.chapters.map(chapter => chapter.title);

// Curso (source) > Módulo 1 > Aula A > Extras, plus Módulo 2 and Módulo 10 (natural order).
const course = source("s1", "Curso de Inglês");
const tree = () => collectionsFromDrive([course], [
  mp3("s1", "00 Boas-vindas.mp3"),
  mp3("s1", "02 Revisão.mp3", [["m1", "Módulo 1"]]), mp3("s1", "01 Abertura.mp3", [["m1", "Módulo 1"]]),
  mp3("s1", "Aula A - parte 1.mp3", [["m1", "Módulo 1"], ["a", "Aula A"]]),
  mp3("s1", "Bônus.mp3", [["m1", "Módulo 1"], ["a", "Aula A"], ["x", "Extras"]]),
  mp3("s1", "Faixa 10.mp3", [["m10", "Módulo 10"]]), mp3("s1", "Faixa 2.mp3", [["m2", "Módulo 2"]]),
]);

describe("audio folders: one LP per folder, at any depth", () => {
  it("every folder gets its own LP, linked to its parent, left to right by depth", () => {
    const all = tree(), nodes = byId(all);
    assert.deepEqual(all.map(node => [node.title, node.depth]), [
      ["Curso de Inglês", 0], ["Módulo 1", 1], ["Aula A", 2], ["Extras", 3], ["Módulo 2", 1], ["Módulo 10", 1],
    ]);
    assert.deepEqual(nodes.get("s1")!.childIds, ["s1/m1", "s1/m2", "s1/m10"], "siblings in natural order (2 before 10)");
    assert.equal(nodes.get("s1/x")!.parentId, "s1/a");
    assert.equal(nodes.get("s1/a")!.parentId, "s1/m1");
    assert.equal(nodes.get("s1")!.parentId, null);
  });

  it("each LP plays only the audio directly in its folder, never another folder's tracks", () => {
    const nodes = byId(tree());
    assert.deepEqual(titles(nodes.get("s1")), ["00 Boas-vindas"]);
    assert.deepEqual(titles(nodes.get("s1/m1")), ["01 Abertura", "02 Revisão"], "in order, without the lesson's or the extras' tracks");
    assert.deepEqual(titles(nodes.get("s1/a")), ["Aula A - parte 1"]);
    assert.deepEqual(titles(nodes.get("s1/x")), ["Bônus"]);
    const everything = [...nodes.values()].flatMap(node => node.chapters.map(chapter => chapter.id));
    assert.equal(new Set(everything).size, everything.length, "no track is in two LPs");
    assert.equal(nodes.get("s1")!.descendants!.length, 7, "the source still knows every track below it (cover, count, deleting it)");
  });

  it("a track's queue is its own folder's LP", () => {
    const nodes = byId(tree());
    for (const node of nodes.values()) for (const chapter of node.chapters) assert.equal(collectionIdOf(chapter), node.id);
    assert.equal(folderCollectionId("s1"), "s1");
  });

  it("a folder holding only subfolders is an LP with no tracks of its own, ready to open", () => {
    const all = collectionsFromDrive([course], [mp3("s1", "Fundo.mp3", [["p", "Pasta"], ["q", "Sub"]])]), nodes = byId(all);
    assert.deepEqual(nodes.get("s1")!.chapters, []); assert.deepEqual(nodes.get("s1/p")!.chapters, []);
    assert.equal(nodes.get("s1")!.status, "ready"); assert.equal(nodes.get("s1/p")!.status, "ready");
    assert.deepEqual(titles(nodes.get("s1/q")), ["Fundo"]);
  });

  it("several links stay separate trees, even with folders of the same id or name", () => {
    const other = source("s2", "Podcast");
    const all = collectionsFromDrive([course, other], [mp3("s1", "a.mp3", [["same", "Temporada 1"]]), mp3("s2", "b.mp3", [["same", "Temporada 1"]])]);
    assert.deepEqual(all.map(node => node.id), ["s1", "s1/same", "s2", "s2/same"]);
    assert.deepEqual(titles(byId(all).get("s2/same")), ["b"]);
  });

  it("a source still being read, failed or empty keeps its LP and says so; its folders follow while it syncs", () => {
    const syncing = collectionsFromDrive([course], [mp3("s1", "a.mp3", [["m", "M"]])], new Map([["s1", { status: "syncing" as const }]]));
    assert.deepEqual(syncing.map(node => node.status), ["syncing", "syncing"]);
    assert.equal(collectionsFromDrive([course], [], new Map([["s1", { status: "error" as const, message: "x" }]]))[0]!.status, "error");
    assert.equal(collectionsFromDrive([course], [])[0]!.status, "empty");
  });

  it("long folder names arrive whole, and tracks listed before folders existed stay in the source's LP", () => {
    const long = "Uma pasta com um nome muito comprido que não cabe numa linha do carrossel de jeito nenhum";
    const all = collectionsFromDrive([course], [mp3("s1", "x.mp3", [["l", long]]), { ...mp3("s1", "antigo.mp3"), folderPath: undefined }]);
    assert.equal(byId(all).get("s1/l")!.title, long);
    assert.deepEqual(titles(byId(all).get("s1")), ["antigo"]);
  });

  it("deep trees and large collections build fast", () => {
    const entries = [];
    for (let folder = 0; folder < 60; folder++) for (let track = 0; track < 40; track++) entries.push(mp3("s1", `Faixa ${track}.mp3`, Array.from({ length: 1 + folder % 6 }, (_, level) => [`d${folder}-${level}`, `Nível ${level} da pasta ${folder}`] as [string, string])));
    const start = performance.now(), all = collectionsFromDrive([course], entries);
    assert.ok(performance.now() - start < 1500);
    assert.equal(all[0]!.descendants!.length, 2400);
    assert.equal(Math.max(...all.map(node => node.depth ?? 0)), 6);
    assert.equal(all.reduce((sum, node) => sum + node.chapters.length, 0), 2400, "every track in exactly one folder");
  });
});
