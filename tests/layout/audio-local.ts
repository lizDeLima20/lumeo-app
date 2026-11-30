// The real Add and Audiobooks screens, with the phone's files and the player simulated: ?locale=es&theme=dark&screen=audiobooks
import { I18nManager, type SupportedLocale } from "../../src/i18n/I18nManager";
import { AppState } from "../../src/core/AppState";
import { PERSONAL_DRIVE_SYNC_VERSION } from "../../src/services/PersonalDriveLibraryService";
import { AudiobooksView } from "../../src/views/AudiobooksView";
import { BookImportView } from "../../src/views/BookImportView";

const params = new URLSearchParams(location.search), locale = params.get("locale") as SupportedLocale, screen = params.get("screen");
(I18nManager.shared as unknown as { repository: unknown }).repository = { load: async () => locale, save: async () => undefined };
await I18nManager.shared.initialize(locale);
document.documentElement.dataset.theme = params.get("theme") ?? "light";
const log: string[] = []; (window as unknown as { audioLog: string[] }).audioLog = log;
const item = (id: string, name: string) => ({ id: `00000000-0000-0000-0000-00000000000${id}`, name, album: "", size: 1000000, durationMs: 60000, addedAt: 1, uri: `file:///x/${id}.mp3` });
let local = [item("1", "01 - Um título de faixa bastante comprido para testar o corte do texto.mp3"), item("2", "02 - Faixa dois.mp3")];
const pickResult = params.get("pick") === "partial"
  ? { cancelled: false, imported: [item("3", "novo.mp3")], rejected: [{ name: "falso.mp3", reason: "INVALID" }] }
  : { cancelled: false, imported: [item("3", "novo.mp3")], rejected: [] };
const plugin = { list: async () => ({ items: local }), pick: async () => { log.push("pick"); return pickResult; }, remove: async ({ id }: { id: string }) => { log.push(`remove:${id.slice(-1)}`); local = local.filter(value => value.id !== id); return { removed: true }; }, addListener: async () => ({ remove: async () => undefined }) };
if (screen === "import") {
  new BookImportView(new AppState(), {} as never, { getAll: async () => [] } as never, { getAll: async () => [] } as never, {} as never, {} as never, () => undefined, () => undefined, undefined, undefined, { plugin: plugin as never, onAdded: () => log.push("added") }).mount(document.getElementById("app")!);
} else {
  const source = { id: "drive1", userId: "personal", name: "Pasta do Drive", driveName: "x", folderUrl: "https://drive.google.com/drive/folders/x", folderId: "x", contentType: "audiobook", createdAt: "2026-10-01T00:00:00Z" };
  let sources = [source];
  const entries = [{ sourceId: "drive1", fileId: "d1", name: "Capítulo do Drive.mp3", mimeType: "audio/mpeg", size: "1000", contentType: "audiobook", genre: "x" }];
  const repository = { all: async () => sources, entries: async () => sources.length ? entries : [], syncState: async () => ({ version: PERSONAL_DRIVE_SYNC_VERSION, completed: true }), saveSyncState: async () => undefined, appendEntries: async () => entries, appendFolders: async () => [], remove: async (id: string) => { log.push(`drive-remove:${id}`); sources = []; } };
  const state = { chapter: null, playing: false, downloading: false, cueing: false, progress: null, position: 0, duration: 0, speed: 1, queueIndex: -1, queueLength: 0, loading: false, artwork: null };
  const player = { subscribe: (listener: (value: unknown) => void) => { listener(state); return () => undefined; }, restore: async () => undefined, toggle: async () => { log.push("toggle"); }, play: async () => { log.push("play"); }, pause: () => undefined, next: async () => undefined, previous: async () => undefined, seek: () => undefined, seekBy: () => undefined, setSpeed: () => undefined, forget: async (id: string) => { log.push(`forget:${id.slice(-1)}`); } };
  new AudiobooksView({ sources: repository as never, service: {} as never, player: player as never, onAdd: () => undefined, localAudio: plugin as never }, () => undefined).mount(document.getElementById("app")!);
}
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 400);
