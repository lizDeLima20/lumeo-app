// The real Explorar view, with a simulated Google Drive answering at the fetch level.
import { AppState } from "../../src/core/AppState";
import { IndexedDbService } from "../../src/services/IndexedDbService";
import { ExternalLibraryStorage } from "../../src/external/ExternalLibraryStorage";
import { GoogleDriveLibraryRepository } from "../../src/external/GoogleDriveLibraryRepository";
import { GoogleDriveLibraryService } from "../../src/external/GoogleDriveLibraryService";
import { PersonalDriveLibraryView } from "../../src/views/PersonalDriveLibraryView";
import { I18nManager } from "../../src/i18n/I18nManager";
import { covers } from "./fixtures";
import { RewardGate } from "../../src/monetization/RewardGate";
import { PreviewRewardServer } from "../../src/monetization/PreviewRewardServer";
import { DialogRewardPrompts } from "../../src/views/RewardPrompts";

const params = new URLSearchParams(location.search);
const sourceCount = Number(params.get("sources") ?? 2);
const longNames = params.get("long") === "1";
// Catalog folders keep their books as books/bk_<64 hex>.epub: a name with no place to break.
const idNames = params.get("bk") === "1";
const bookName = (s: number, g: number, b: number): string => idNames ? `bk_${(String(s) + g + b).padEnd(4, "0")}${"5c8e2a9f".repeat(8).slice(4)}.epub`
  : longNames ? `Livro_${s}${g}${b}_Titulo_Muito_Longo_Sem_Espacos_Para_Testar_Quebra_Final_Revisado.pdf` : `Livro ${s}${g}${b}.pdf`;
const coverKinds = ["tall", "wide", "square", "huge", "skinny"] as const;
// Folder ids: root folders R0..Rn, each with 2 genre subfolders and books.
const folders = new Map<string, { name: string; children: Array<{ id: string; name: string; mimeType: string; size?: string; thumbnailLink?: string }> }>();
for (let s = 0; s < sourceCount; s++) {
  const root = `R${s}`;
  const genres = [0, 1].map(g => `G${s}${g}`);
  folders.set(root, { name: longNames ? `Biblioteca Pessoal Número ${s + 1} com um Nome de Pasta Muito Comprido Mesmo` : `Fonte ${s + 1}`, children: genres.map((id, g) => ({ id, name: longNames ? `Gênero_com_nome_enorme_sem_espacos_${s}${g}` : ["Autoajuda", "Romance"][g]!, mimeType: "application/vnd.google-apps.folder" })) });
  genres.forEach((id, g) => folders.set(id, { name: id, children: Array.from({ length: 9 }, (_, b) => ({ id: `F${s}${g}${b}`, name: bookName(s, g, b), mimeType: idNames ? "application/epub+zip" : "application/pdf", size: "1048576", thumbnailLink: covers[coverKinds[(s + g + b) % coverKinds.length]] })) }));
}
// ?catalog=1: the first source is a Lumeo-prepared collection (books/, covers/, catalog.json) whose files are
// stored as bk_<hash>.epub; the others stay ordinary folders. window.catalogCase lists what each should read.
const HASHES = ["9bfeb06c41d27e5a8f3b0c9d1e2f4a6b8c0d2e4f6a8b0c2d4e6f8a0b2c4d6e8f", "4e1a7c3b9d0f2e6a8c5b7d9f1a3c5e7b9d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c", "0c2e4a6b8d0f1a3c5e7b9d1f3a5c7e9b"];
if (params.get("catalog") === "1") {
  const book = (id: string, name: string) => ({ id, name, mimeType: "application/epub+zip", size: "1048576" });
  folders.set("R0", { name: "Clássicos Lumeo", children: [{ id: "BK", name: "books", mimeType: "application/vnd.google-apps.folder" }, { id: "CV", name: "covers", mimeType: "application/vnd.google-apps.folder" }, { id: "CJ", name: "catalog.json", mimeType: "application/json" }] });
  folders.set("BK", { name: "books", children: [book("C1", `bk_${HASHES[0]}.epub`), book("C2", "O_Alienista.epub"), book("C3", "Memorias_Postumas_de_Bras_Cubas.epub"), book("C4", `bk_${HASHES[2]}.epub`)] });
  folders.set("CV", { name: "covers", children: [] });
}
const catalogRows = [
  { bookId: "1", title: "Dom Casmurro", author: "Machado de Assis", bookPath: `books/bk_${HASHES[0]}.epub`, driveFileId: "C1", synopsis: "Bentinho e Capitu." },
  { bookId: "2", title: "1b95f813d4e04939c1d5dfc0e3439890", author: "Machado de Assis", bookPath: "books/O_Alienista.epub", driveFileId: "C2" },
  { bookId: "3", author: "Machado de Assis", bookPath: "books/Memorias_Postumas_de_Bras_Cubas.epub", driveFileId: "C3" },
  { bookId: "4", title: `bk_${HASHES[2]}`, bookPath: `books/bk_${HASHES[2]}.epub`, driveFileId: "C4" },
];
(window as unknown as { catalogCase: unknown }).catalogCase = { C1: "Dom Casmurro", C2: "O Alienista", C3: "Memorias Postumas de Bras Cubas", C4: null, hashes: HASHES };
// ?gate=1: the free plan's video gate as in the test APK (preview server, the real dialog), with a
// video that the harness finishes or abandons (window.videoEnds). A folder "NOVA" to paste.
folders.set("NOVA", { name: "Coleção Nova", children: [] });
if (params.get("gate") === "1") {
  let saved: string | null = null; const server = new PreviewRewardServer({ load: () => saved, save: value => { saved = value; } });
  const ends = window as unknown as { videoEnds: boolean; videosShown: number }; ends.videoEnds = true; ends.videosShown = 0;
  const videos = { ensureReady: async () => true, show: async (ticket: string) => { ends.videosShown++; if (ends.videoEnds) server.markEarned(ticket); return { earned: ends.videoEnds }; } };
  RewardGate.current = new RewardGate(true, null, server, videos, new DialogRewardPrompts(() => undefined, () => undefined), { load: () => [], save: () => undefined }, undefined, async () => undefined);
}
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
// ?fail=<folder> makes Google limit that folder's listing: the sync stops there and says it is pending.
const failing = params.get("fail");
const fakeFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));
  const path = url.pathname.replace("/drive/v3/", "");
  if (path === "files") {
    const q = url.searchParams.get("q") ?? ""; const parent = /'([^']+)' in parents/.exec(q)?.[1] ?? "";
    if (/name = /.test(q)) return json({ files: [] });
    if (failing && parent === failing) return new Response(JSON.stringify({ error: { code: 429, errors: [{ reason: "rateLimitExceeded" }], message: "limit" } }), { status: 429, headers: { "content-type": "application/json" } });
    return json({ files: folders.get(parent)?.children ?? [] });
  }
  const id = decodeURIComponent(path.replace("files/", ""));
  if (id === "CJ") return url.searchParams.get("alt") === "media" ? new Response(JSON.stringify(catalogRows), { status: 200, headers: { "content-type": "application/json" } }) : json({ id, name: "catalog.json", mimeType: "application/json" });
  if (folders.has(id)) return json({ id, name: folders.get(id)!.name, mimeType: "application/vnd.google-apps.folder" });
  return json({ id, name: `${id}.pdf`, mimeType: "application/pdf" });
};

await I18nManager.shared.initialize().catch(() => undefined);
// ?lang=en-US or ?lang=es shows the screen in that language.
await I18nManager.shared.setLocale((new URLSearchParams(location.search).get("lang") ?? "pt-BR") as "pt-BR").catch(() => undefined);

const database = new IndexedDbService(`harness-${sourceCount}-${longNames ? "long" : "short"}-${Date.now()}`);
const repository = new GoogleDriveLibraryRepository(new ExternalLibraryStorage(database), "personal");
for (let s = 0; s < sourceCount; s++) await repository.saveLink(`https://drive.google.com/drive/folders/R${s}`, "book", folders.get(`R${s}`)!.name);
const drive = new GoogleDriveLibraryService("", fakeFetch, "fake-key", async () => null);
// A download that stays in progress, as in the moment the video shows.
const importer = { importListedFile: () => new Promise(() => undefined), reclassifyListedFiles: async () => [] };
const view = new PersonalDriveLibraryView(new AppState(), repository, drive, importer as never, () => undefined, () => undefined, async () => undefined, params.get("add") === "1");
document.documentElement.dataset.theme = params.get("theme") ?? "dark";
view.mount(document.getElementById("app")!);
// The free plan's real dialogs, to read the download prompt ("Liberar 2 downloads") in each language.
(window as unknown as { rewardPrompts: DialogRewardPrompts }).rewardPrompts = new DialogRewardPrompts(() => undefined, () => undefined);
(window as unknown as { layoutReady: boolean }).harnessReady = true;
