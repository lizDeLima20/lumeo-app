import { Capacitor, registerPlugin, type Plugin, type PluginListenerHandle } from "@capacitor/core";
import { stripExtension, type AudiobookChapter, type AudiobookCollection } from "./AudiobookLibrary";

export interface LocalAudioItem { id: string; name: string; album?: string; size: number; durationMs: number; addedAt: number; uri: string; }
export type LocalAudioRejection = "INVALID" | "NO_SPACE" | "DUPLICATE" | "FAILED";
export interface LocalAudioPick { cancelled: boolean; imported: LocalAudioItem[]; rejected: Array<{ name: string; reason: LocalAudioRejection }>; }
export interface LocalAudioProgress { current: number; total: number; name: string; percent: number; }
export interface LocalAudioPlugin extends Plugin {
  pick(): Promise<LocalAudioPick>;
  list(): Promise<{ items: LocalAudioItem[] }>;
  remove(options: { id: string }): Promise<{ removed: boolean }>;
  addListener(event: "progress", listener: (value: LocalAudioProgress) => void): Promise<PluginListenerHandle>;
}
const plugin = registerPlugin<LocalAudioPlugin>("LocalAudio");

/** MP3 files added from the phone (Android only): the files stay in the app, and nothing here needs Drive. */
export const LocalAudio = {
  get available(): boolean { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LocalAudio"); },
  plugin,
};

export const LOCAL_AUDIO_SOURCE = "local-audio";

export function localCollectionId(album: string): string { return `${LOCAL_AUDIO_SOURCE}:${album}`; }

/** The id stays with the file, so its position survives even if its album tag is read differently. */
export function chapterFromLocal(item: LocalAudioItem, collection: string): AudiobookChapter {
  return { id: `audio:${LOCAL_AUDIO_SOURCE}:${item.id}`, sourceId: localCollectionId(item.album?.trim() ?? ""), fileId: item.id, name: item.name, title: stripExtension(item.name), mimeType: "audio/mpeg", size: String(item.size), collection, folderPath: [], localUri: item.uri };
}

/** One LP per album in the files' tags; files without one share "My audio". Shown after the Drive ones. */
export function collectionsFromLocal(items: readonly LocalAudioItem[], untitled: string): AudiobookCollection[] {
  const groups = new Map<string, LocalAudioItem[]>();
  for (const item of items) { const album = item.album?.trim() ?? ""; groups.set(album, [...(groups.get(album) ?? []), item]); }
  return [...groups].map(([album, tracks]) => {
    const title = album || untitled;
    const chapters = tracks.map(track => chapterFromLocal(track, title)).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }));
    return { id: localCollectionId(album), title, chapters, status: "ready" as const };
  }).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }));
}

/** What to say after an import: how many came in, and why each of the others did not. */
export function importSummary(result: LocalAudioPick, t: (key: "audio.local.added" | "audio.local.invalid" | "audio.local.noSpace" | "audio.local.duplicate" | "audio.local.failed", parameters?: Readonly<Record<string, string | number>>) => string): string {
  const parts: string[] = [];
  if (result.imported.length) parts.push(t("audio.local.added", { count: result.imported.length }));
  for (const { name, reason } of result.rejected) parts.push(t(reason === "INVALID" ? "audio.local.invalid" : reason === "NO_SPACE" ? "audio.local.noSpace" : reason === "DUPLICATE" ? "audio.local.duplicate" : "audio.local.failed", { name }));
  return parts.join(" ");
}
