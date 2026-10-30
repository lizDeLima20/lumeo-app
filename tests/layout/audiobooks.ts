// The real audiobooks screen with a player held in one state, to check the player's look and fit.
import { I18nManager } from "../../src/i18n/I18nManager";
import type { AudiobookChapter } from "../../src/audiobooks/AudiobookLibrary";
import type { AudiobookPlayerState } from "../../src/audiobooks/AudiobookPlayer";
import { PERSONAL_DRIVE_SYNC_VERSION } from "../../src/services/PersonalDriveLibraryService";
import { AudiobooksView } from "../../src/views/AudiobooksView";
import { covers } from "./fixtures";

// ?lang=en-US or ?lang=es shows the screen in that language.
await I18nManager.shared.setLocale((new URLSearchParams(location.search).get("lang") ?? "pt-BR") as "pt-BR").catch(() => undefined);
const params = new URLSearchParams(location.search), mode = params.get("mode") ?? "playing", withArt = params.get("art") === "1";
const source = { id: "s1", userId: "personal", name: "Como fazer amigos e influenciar pessoas - Audio-book", driveName: "x", folderUrl: "https://drive.google.com/drive/folders/f1", folderId: "f1", contentType: "audiobook" as const, createdAt: "x", updatedAt: "x" };
const entries = Array.from({ length: 12 }, (_, i) => ({ sourceId: "s1", fileId: `a${i}`, name: `${String(i + 1).padStart(2, "0")} - Parte ${i + 1} – Técnicas fundamentais para lidar com pessoas.mp3`, mimeType: "audio/mpeg", size: "14000000", genre: "Audiolivros", contentType: "audiobook" as const, collectionPath: [], folderPath: [] }));
const chapter: AudiobookChapter = { id: "audio:s1:a2", sourceId: "s1", fileId: "a2", name: entries[2]!.name, title: "03 - Parte 1 – Técnicas fundamentais para lidar com pessoas", mimeType: "audio/mpeg", collection: source.name, folderPath: [] };
const state: AudiobookPlayerState = { chapter, playing: mode === "playing", downloading: false, cueing: mode === "loading", loading: mode === "loading", progress: null, position: mode === "paused" ? 760 : 7, duration: 868, speed: 1, queueIndex: 2, queueLength: 12, artwork: withArt ? covers.square : null };
const player = { subscribe: (listener: (value: AudiobookPlayerState) => void) => { listener(state); return () => undefined; }, restore: async () => undefined, toggle: async () => undefined, play: async () => undefined,
  next: async () => undefined, previous: async () => undefined, seek: () => undefined, seekBy: () => undefined, setSpeed: () => undefined };
const sources = { all: async () => [source], entries: async () => entries, syncState: async () => ({ version: PERSONAL_DRIVE_SYNC_VERSION, completed: true, queue: [], folders: 0, files: 12, updatedAt: "x" }),
  saveSyncState: async () => undefined, appendEntries: async () => entries, appendFolders: async () => [] };
document.documentElement.dataset.theme = "dark";
new AudiobooksView({ sources: sources as never, service: {} as never, player: player as never, onAdd: () => undefined }, () => undefined).mount(document.getElementById("app")!);
if (params.get("full") === "1") setTimeout(() => (document.querySelector(".audiobook-main-player__visual") as HTMLElement)?.click(), 300);
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 900);
