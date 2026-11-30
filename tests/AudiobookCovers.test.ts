import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { AudiobookCovers } from "../src/audiobooks/AudiobookCovers";
import { collectionsFromDrive, coverChain, type AudiobookChapter } from "../src/audiobooks/AudiobookLibrary";
import type { GoogleDriveLibraryEntry, GoogleDriveLibrarySource } from "../src/external/GoogleDriveLibraryRepository";
import { audioCoverOf } from "../src/services/PersonalDriveLibraryService";

/* Audiobook pictures: the chapter's own, else its folder's (inherited from the folders above), else the
 * Lumeo default - the same everywhere, read by Drive file id (a thumbnail link expires in hours). */
Object.assign(globalThis, { requestAnimationFrame: (run: () => void) => setTimeout(run, 0) });
const tick = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));

it("a capa de uma pasta: a imagem com nome de capa; sem nome, a única imagem da pasta; várias soltas, nenhuma", () => {
  assert.equal(audioCoverOf([{ name: "01.mp3" }, { name: "foto.jpg" }, { name: "capa.jpg" }])?.name, "capa.jpg");
  assert.equal(audioCoverOf([{ name: "01.mp3" }, { name: "Curso de Desenvolvimento Pessoal.jpg" }])?.name, "Curso de Desenvolvimento Pessoal.jpg");
  assert.equal(audioCoverOf([{ name: "01.mp3" }, { name: "a.png" }, { name: "b.png" }]), undefined, "a random illustration never becomes the cover");
  assert.equal(audioCoverOf([{ name: "01.mp3" }]), undefined);
});

it("herança: cada pasta passa a capa adiante às de dentro que não têm a sua", () => {
  const covers = new Map([["SRC", "imgCurso"], ["F2", "imgPasta2"]]);
  assert.deepEqual(coverChain("SRC", ["F1"], covers), ["imgCurso"], "folder without its own: the course's");
  assert.deepEqual(coverChain("SRC", ["F2", "F2a"], covers), ["imgPasta2", "imgCurso"], "nearest first");
  const source: GoogleDriveLibrarySource = { id: "s1", userId: "u", name: "Curso de Desenvolvimento Pessoal", folderUrl: "", folderId: "SRC", contentType: "audiobook", createdAt: "", updatedAt: "" };
  const entry = (id: string, path: Array<{ id: string; name: string }>, extra: Partial<GoogleDriveLibraryEntry> = {}): GoogleDriveLibraryEntry => ({ sourceId: "s1", fileId: id, name: `${id}.mp3`, mimeType: "audio/mpeg", genre: "", thumbnailUrl: "", contentType: "audiobook", folderPath: path, parentFolderId: path.at(-1)?.id ?? "SRC", ...extra });
  const entries = [entry("c1", [], { coverDriveFileId: "imgCurso" }), entry("c2", []), entry("c3", []), entry("p1", [{ id: "F1", name: "Pasta 1" }]), entry("p2", [{ id: "F2", name: "Pasta 2" }])];
  const collections = collectionsFromDrive([source], entries, new Map(), new Map([["F2", "imgPasta2"]]));
  const byTitle = new Map(collections.map(value => [value.title, value]));
  assert.deepEqual(byTitle.get("Curso de Desenvolvimento Pessoal")?.coverIds, ["imgCurso"], "known from its own files");
  assert.deepEqual(byTitle.get("Pasta 1")?.chapters[0]?.coverIds, ["imgCurso"]);
  assert.deepEqual(byTitle.get("Pasta 2")?.chapters[0]?.coverIds, ["imgPasta2", "imgCurso"]);
  // The hierarchy and the order stay as in Drive: the course's 3 chapters, then its folders.
  assert.deepEqual(collections.map(value => [value.title, value.chapters.length]), [["Curso de Desenvolvimento Pessoal", 3], ["Pasta 1", 1], ["Pasta 2", 1]]);
});

const chapter = (extra: Partial<AudiobookChapter> = {}): AudiobookChapter => ({ id: "audio:s1:c1", sourceId: "s1", fileId: "c1", name: "c1.mp3", title: "c1", mimeType: "audio/mpeg", collection: "Curso", folderPath: [], ...extra });
function reader(images: Record<string, string | null>, own: string | null = null) {
  const asked: string[] = [], saved = new Map<string, string>();
  return { asked, saved, value: { image: async (id: string) => { asked.push(`image:${id}`); return images[id] ?? null; }, own: async () => { asked.push("own"); return own; },
    cache: { get: async (key: string) => saved.get(key) ?? null, save: async (key: string, value: string) => { saved.set(key, value); } } } };
}

it("ordem: a capa da própria faixa; senão a da pasta (a mais próxima que existir); senão a padrão do Lumeo", async () => {
  const files = reader({ imgPasta2: null, imgCurso: "data:image/webp;base64,CURSO" }), covers = new AudiobookCovers(files.value);
  const item = chapter({ coverIds: ["imgPasta2", "imgCurso"] });
  assert.equal(covers.peek(item), "", "nothing known yet: the Lumeo default");
  covers.request(item); await tick(20);
  assert.equal(covers.peek(item), "data:image/webp;base64,CURSO", "its folder has none that can be read: the course's");
  assert.deepEqual(files.asked, ["image:imgPasta2", "image:imgCurso"]);
  // The cover inside the MP3, read by the player, wins from then on, everywhere, and is kept.
  covers.remember(item.id, "data:image/jpeg;base64,EMBUTIDA");
  assert.equal(covers.peek(item), "data:image/jpeg;base64,EMBUTIDA");
  assert.equal(files.saved.get("audio-embedded:audio:s1:c1"), "data:image/jpeg;base64,EMBUTIDA");
  const none = new AudiobookCovers(reader({}).value), bare = chapter({ id: "audio:s1:x", fileId: "x" });
  none.request(bare); await tick(20); assert.equal(none.peek(bare), "", "really no cover: the Lumeo default");
});

it("a miniatura do próprio arquivo é pedida só quando o Drive a tem; cada imagem é lida uma vez para todos os capítulos", async () => {
  const files = reader({ imgCurso: "data:CURSO" }, "data:OWN"), covers = new AudiobookCovers(files.value);
  const chapters = [1, 2, 3].map(n => chapter({ id: `audio:s1:c${n}`, fileId: `c${n}`, coverIds: ["imgCurso"] }));
  chapters.forEach(item => covers.request(item)); await tick(20);
  assert.equal(files.asked.filter(name => name === "image:imgCurso").length, 1, "the folder's image once");
  assert.ok(!files.asked.includes("own"), "no thumbnail of its own: not asked");
  const owned = chapter({ id: "audio:s1:c9", fileId: "c9", ownThumbnail: true, coverIds: ["imgCurso"] });
  covers.request(owned); await tick(20); assert.equal(covers.peek(owned), "data:OWN");
  assert.equal(covers.peekCollection({ id: "s1", title: "Curso", chapters, coverIds: ["imgCurso"] }), "data:CURSO", "the carousel's LP: its folder's cover");
});

it("a tela usa a mesma capa no carrossel, nos cartões, no miniplayer e no disco; a listagem guarda o id da imagem", () => {
  const view = readFileSync("src/views/AudiobooksView.ts", "utf8"), service = readFileSync("src/services/PersonalDriveLibraryService.ts", "utf8");
  assert.match(view, /const art = state\.artwork \|\| this\.artOf\(active\);/);
  assert.match(view, /mini\.cover\.replaceChildren\(this\.cover\(active, false, art\)\); main\.visual\.replaceChildren\(this\.turntable\(active, art\)\); full\.cover\.replaceChildren\(this\.turntable\(active, art\)\);/);
  assert.match(view, /url = art \|\| this\.artOf\(chapter\); cover\.dataset\.coverChapter = chapter\.id;/);
  assert.match(view, /this\.dependencies\.covers\.peekCollection\(collection\)/);
  assert.match(service, /entry\.coverDriveFileId = audioFolderCover\.id;/);
  assert.match(service, /coverFileId: audioFolderCover\.id/);
});
