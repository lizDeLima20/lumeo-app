// The real audiobooks screen with a player held in one state, to check the player's look and fit.
import { I18nManager } from "../../src/i18n/I18nManager";
import type { AudiobookChapter } from "../../src/audiobooks/AudiobookLibrary";
import type { AudiobookPlayerState } from "../../src/audiobooks/AudiobookPlayer";
import { PERSONAL_DRIVE_SYNC_VERSION } from "../../src/services/PersonalDriveLibraryService";
import { AUDIO_COVER_RULES, AudiobooksView } from "../../src/views/AudiobooksView";
import { AudiobookCovers } from "../../src/audiobooks/AudiobookCovers";
import { covers } from "./fixtures";

// ?lang=en-US or ?lang=es shows the screen in that language.
await I18nManager.shared.setLocale((new URLSearchParams(location.search).get("lang") ?? "pt-BR") as "pt-BR").catch(() => undefined);
const params = new URLSearchParams(location.search), mode = params.get("mode") ?? "playing", withArt = params.get("art") === "1";
const source = { id: "s1", userId: "personal", name: "Como fazer amigos e influenciar pessoas - Audio-book", driveName: "x", folderUrl: "https://drive.google.com/drive/folders/f1", folderId: "f1", contentType: "audiobook" as const, createdAt: "x", updatedAt: "x" };
const flat = Array.from({ length: 12 }, (_, i) => ({ sourceId: "s1", fileId: `a${i}`, name: `${String(i + 1).padStart(2, "0")} - Parte ${i + 1} – Técnicas fundamentais para lidar com pessoas.mp3`, mimeType: "audio/mpeg", size: "14000000", genre: "Audiolivros", contentType: "audiobook" as const, collectionPath: [], folderPath: [] }));
// ?mode=tree: two sources, folders four levels deep (long names included), each with its own tracks.
const podcast = { ...source, id: "s2", name: "Podcast de histórias", folderId: "f2", folderUrl: "https://drive.google.com/drive/folders/f2" };
const track = (sourceId: string, name: string, path: Array<[string, string]> = []) => ({ sourceId, fileId: `${sourceId}-${path.map(([id]) => id).join("-")}-${name}`, name: `${name}.mp3`, mimeType: "audio/mpeg", size: "9000000", genre: "Audiolivros", contentType: "audiobook" as const,
  collectionPath: path.map(([, title]) => title), folderPath: path.map(([id, title]) => ({ id, name: title })) });
const module1: [string, string] = ["m1", "Módulo 1 – Fundamentos para lidar com pessoas e conquistar a confiança delas"], lesson: [string, string] = ["a", "Aula A"], extras: [string, string] = ["x", "Extras"];
const tree = [
  track("s1", "00 Boas-vindas"), track("s1", "01 Abertura", [module1]), track("s1", "02 Revisão", [module1]),
  track("s1", "Aula A – parte 1", [module1, lesson]), track("s1", "Aula A – parte 2", [module1, lesson]), track("s1", "Bônus", [module1, lesson, extras]),
  track("s1", "Faixa 2", [["m2", "Módulo 2"]]), track("s1", "Faixa 10", [["m10", "Módulo 10"]]), track("s2", "Episódio 1", [["t1", "Temporada 1"]]),
];
// ?mode=course: "Curso de Desenvolvimento Pessoal" as in the Phoenix video - 3 chapters of its own and 10
// folders of 2 chapters each; a cover image on the course's folder and another on "Pasta 4" only.
const course = { ...source, name: "Curso de Desenvolvimento Pessoal", folderId: "fc" };
const courseEntries = [
  ...[1, 2, 3].map(n => ({ ...track("s1", `Capítulo ${n}`), parentFolderId: "fc", contentType: "audiobook" as const, coverDriveFileId: "imgCurso" })),
  ...Array.from({ length: 10 }, (_, f) => [1, 2].map(n => ({ ...track("s1", `Aula ${f + 1}.${n}`, [[`p${f + 1}`, `Pasta ${String(f + 1).padStart(2, "0")}`]]), parentFolderId: `p${f + 1}`, contentType: "audiobook" as const }))).flat(),
];
const courseFolders = [{ sourceId: "s1", folderId: "fc", parentFolderId: null, name: course.name, depth: 0, coverFileId: "imgCurso" }, { sourceId: "s1", folderId: "p4", parentFolderId: "fc", name: "Pasta 04", depth: 1, coverFileId: "imgPasta4" }];
const entries = mode === "tree" ? tree : mode === "course" ? courseEntries : flat;
const chapter: AudiobookChapter = { id: "audio:s1:a2", sourceId: "s1", fileId: "a2", name: entries[2]!.name, title: "03 - Parte 1 – Técnicas fundamentais para lidar com pessoas", mimeType: "audio/mpeg", collection: source.name, folderPath: [] };
const state: AudiobookPlayerState = { chapter, playing: mode === "playing", downloading: false, cueing: mode === "loading", loading: mode === "loading", progress: null, position: mode === "paused" ? 760 : 7, duration: 868, speed: 1, queueIndex: 2, queueLength: 12, artwork: withArt ? covers.square : null };
// What was asked to play, and with which queue: a folder must queue only its own tracks.
const audioLog: string[] = []; (window as unknown as { audioLog: string[] }).audioLog = audioLog;
const playLog: string[] = []; (window as unknown as { playLog: string[] }).playLog = playLog;
const player = { contents: null as unknown, subscribe: (listener: (value: AudiobookPlayerState) => void) => { if (mode !== "tree" && mode !== "course") listener(state); return () => undefined; }, restore: async () => undefined,
  toggle: async (value: AudiobookChapter, queue?: AudiobookChapter[]) => { audioLog.push(`${value.title}|${(queue ?? []).map(item => item.title).join("+")}`); }, play: async (value: AudiobookChapter, queue?: AudiobookChapter[]) => { playLog.push(`${value.title}|${(queue ?? []).map(item => item.title).join("+")}`); },
  next: async () => undefined, previous: async () => undefined, seek: () => undefined, seekBy: () => undefined, setSpeed: () => undefined };
const sources = { folders: async () => mode === "course" ? courseFolders : [], all: async () => mode === "tree" ? [source, podcast] : mode === "course" ? [course] : [source], entries: async () => entries, syncState: async () => ({ audioCovers: AUDIO_COVER_RULES, version: PERSONAL_DRIVE_SYNC_VERSION, completed: true, queue: [], folders: 0, files: entries.length, updatedAt: "x" }),
  saveSyncState: async () => undefined, appendEntries: async () => entries, appendFolders: async () => [] };
document.documentElement.dataset.theme = params.get("theme") ?? "dark";
// ?premium=1: the account's Premium validated (the gold mark shows); otherwise free.
document.documentElement.dataset.premium = params.get("premium") === "1" ? "active" : "inactive";
// Pictures as Drive would give them: the course's and "Pasta 4"'s images, read by file id.
const swatch = (color: string, label: string) => `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/><text x="6" y="38" font-size="14" fill="#fff">${label}</text></svg>`)}`;
const images: Record<string, string> = { imgCurso: swatch("#0a6e5c", "CURSO"), imgPasta4: swatch("#7a2e8f", "P4") };
const coverService = new AudiobookCovers({ image: async id => images[id] ?? null, own: async () => null, cache: { get: async () => null, save: async () => undefined } });
new AudiobooksView({ sources: sources as never, service: {} as never, player: player as never, onAdd: () => undefined, ...(mode === "course" ? { covers: coverService } : {}) }, () => undefined).mount(document.getElementById("app")!);
(window as unknown as { audiobooksTest: unknown }).audiobooksTest = { contents: () => player.contents, images };
if (params.get("full") === "1") setTimeout(() => (document.querySelector(".audiobook-main-player__visual") as HTMLElement)?.click(), 300);
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 900);
