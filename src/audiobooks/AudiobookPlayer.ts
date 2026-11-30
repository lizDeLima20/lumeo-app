import type { GoogleLibraryFile } from "../external/GoogleDriveLibraryService";
import { GoogleDriveLibraryService } from "../external/GoogleDriveLibraryService";
import { AudiobookProgressRepository } from "../repositories/AudiobookProgressRepository";
import { LocalAudiobookFileStore } from "../services/LocalAudiobookFileStore";
import { collectionIdOf, type AudiobookChapter } from "./AudiobookLibrary";
import { NativeAudiobook, type NativeAudiobookItem, type NativeAudiobookState } from "./NativeAudiobook";
import type { AudiobookAccessCheck } from "./AudiobookAccess";
import { I18nManager, type TranslationKey } from "../i18n/I18nManager";

/** Sent when the last chapter of an audiobook's folder ends, with that folder's chapters (local data only). */
export const AUDIOBOOK_FINISHED_EVENT = "lumeo:audiobook-finished";
export interface AudiobookFinishedDetail { id: string; title: string; chapters: AudiobookChapter[]; cover?: string; }

const tr = (key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string => I18nManager.shared.t(key, parameters);

export interface AudiobookPlayerState { chapter: AudiobookChapter | null; playing: boolean; downloading: boolean; cueing: boolean; progress: number | null; position: number; duration: number; speed: number; queueIndex: number; queueLength: number; error?: string;
  /** The chapter is coming from Drive (not on the device yet): playback starts when enough arrived. */
  loading?: boolean;
  /** The cover inside the audio file, when it has one (a data URL). */
  artwork?: string | null; }
type Listener = (state: AudiobookPlayerState) => void;
/** The Android player, as far as this class uses it (a stand-in in tests). */
export type NativeAudiobookPlayer = Pick<typeof NativeAudiobook.plugin, "open" | "play" | "pause" | "next" | "previous" | "seekTo" | "seekBy" | "setSpeed" | "getState" | "addListener"> & Partial<Pick<typeof NativeAudiobook.plugin, "savedPositions" | "stop">>;

/** A single player. On Android, chapters play in Lumeo's native player, which goes on in the
 * background with controls in the notification and on the lock screen; it streams from Drive
 * and keeps each chapter on the device. Elsewhere, or if that player cannot read a chapter,
 * chapters download in full once, then use a private OPFS/IDB blob URL offline. The Drive
 * service owns the public-vs-private transport decision. */
export class AudiobookPlayer {
  private readonly audio = new Audio(); private url: string | null = null; private active: AudiobookChapter | null = null; private listeners = new Set<Listener>(); private queue: AudiobookChapter[] = [];
  private state: AudiobookPlayerState = { chapter: null, playing: false, downloading: false, cueing: false, progress: null, position: 0, duration: 0, speed: 1, queueIndex: -1, queueLength: 0, loading: false, artwork: null };
  /** Covers found inside audio files, by chapter. */
  private readonly artworks = new Map<string, string>();
  private playingRequest: Promise<void> | null = null;
  private cueGeneration = 0;
  private lastPersist = 0;
  private disposed = false;
  private nativeListener: { remove(): Promise<void> } | null = null;
  /** Whether the active chapter is in the native player (false: this page's audio element). */
  private nativeActive = false;
  /** The tone arm is still moving to the record: the native player waits for it. */
  private nativeCueing = false;
  /** Chapters already retried after the native player failed them, so a retry is tried once. */
  private readonly nativeRetried = new Set<string>();
  /** A chapter being handed to the native player; until then its events are of the old one. */
  private nativeOpening: string | null = null;
  /** Chapters of a queue dropped because a local file was removed, until one of them is played again. */
  private readonly forgotten = new Set<string>();
  /** The chapter the native player has loaded (a restored chapter is shown before it is loaded). */
  private nativeLoaded: string | null = null;
  /** The chapter whose end was already handled (the native player repeats its last state). */
  private endedAt: string | null = null;
  private readonly onVisibility = (): void => { if (typeof document !== "undefined" && document.visibilityState === "visible") this.resumeWaiting(); };
  public constructor(private readonly drive: GoogleDriveLibraryService, private readonly files: LocalAudiobookFileStore, private readonly progress: AudiobookProgressRepository,
    private readonly native: NativeAudiobookPlayer | null = NativeAudiobook.available ? NativeAudiobook.plugin : null) {
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
    this.audio.preload = "metadata";
    this.audio.addEventListener("loadedmetadata", () => { this.update({ duration: finite(this.audio.duration), progress: null }); void this.resumeSavedPosition(); });
    this.audio.addEventListener("timeupdate", () => { this.update({ position: finite(this.audio.currentTime), duration: finite(this.audio.duration) }); void this.persist(false); });
    this.audio.addEventListener("play", () => this.update({ playing: true, cueing: false, error: undefined }));
    this.audio.addEventListener("pause", () => { this.update({ playing: false, cueing: false }); void this.persist(true); });
    this.audio.addEventListener("ended", () => { this.update({ playing: false, cueing: false, position: finite(this.audio.duration) }); void this.persist(true); void this.advance().catch(() => undefined); });
    this.audio.addEventListener("error", () => this.update({ playing: false, downloading: false, cueing: false, error: tr("audio.error.file") }));
    if (this.native) {
      void this.native.addListener("state", value => { if (!this.disposed) this.nativeState(value); }).then(listener => {
        if (this.disposed) void listener.remove(); else this.nativeListener = listener;
      }).catch(() => undefined);
      // A chapter may still be playing from before this screen was (re)opened.
      void this.native.getState().then(value => { if (!this.disposed) this.nativeState(value); }).catch(() => undefined);
    }
  }
  /**
   * Opening the audiobooks again: the chapter listened to last comes back where it stopped,
   * paused, so the play button continues it. A chapter heard to the end continues with the
   * next one. Nothing happens when a chapter is already in the player.
   */
  public async restore(collections: ReadonlyArray<readonly AudiobookChapter[]>): Promise<void> {
    if (this.active) return;
    await this.mergeNativePositions();
    if (this.active) return;
    const queues = new Map<string, readonly AudiobookChapter[]>();
    collections.forEach(queue => queue.forEach(chapter => queues.set(chapter.id, queue)));
    if (!queues.size) return;
    const saved = await this.progress.latest(new Set(queues.keys())).catch(() => null);
    if (!saved || this.active) return;
    const queue = queues.get(saved.audiobookId)!;
    let index = queue.findIndex(chapter => chapter.id === saved.audiobookId), position = resumeAt(saved);
    if (position === 0 && saved.positionSeconds > 0 && index + 1 < queue.length) { index += 1; position = resumeAt(await this.progress.get(queue[index]!.id).catch(() => null)); }
    // A chapter the user started while the progress was read wins over the restored one.
    if (this.active) return;
    const chapter = queue[index]!;
    this.queue = [...queue]; this.active = chapter;
    this.update({ chapter, playing: false, cueing: false, downloading: false, loading: false, progress: null, position, duration: chapter.id === saved.audiobookId ? saved.durationSeconds ?? 0 : 0, queueIndex: index, queueLength: queue.length, error: undefined, artwork: this.artworks.get(chapter.id) ?? null });
  }
  /** Positions the native player saved after this screen was closed win over older ones here. */
  private async mergeNativePositions(): Promise<void> {
    const saved = await this.native?.savedPositions?.().catch(() => null);
    for (const [id, value] of Object.entries(saved?.items ?? {})) {
      if (!(value.at > 0)) continue;
      const at = new Date(value.at).toISOString(), current = await this.progress.get(id).catch(() => null);
      if (current && current.updatedAt >= at) continue;
      await this.progress.save({ audiobookId: id, positionSeconds: value.positionMs / 1000, durationSeconds: value.durationMs / 1000 || current?.durationSeconds, updatedAt: at }).catch(() => undefined);
    }
  }
  public subscribe(listener: Listener): () => void { this.listeners.add(listener); listener(this.state); return () => this.listeners.delete(listener); }
  public async toggle(chapter: AudiobookChapter, queue?: readonly AudiobookChapter[]): Promise<void> {
    if (queue?.length) this.setQueue(queue);
    if (this.active?.id === chapter.id && (this.state.playing || this.state.cueing)) { this.pause(); return; }
    if (this.active?.id === chapter.id && this.nativeActive && this.native && this.nativeLoaded === chapter.id) { await this.cueNative(chapter.id); return; }
    if (this.active?.id === chapter.id && this.audio.src) { await this.cueAndPlay(chapter.id); return; }
    await this.play(chapter, queue);
  }
  public async play(chapter: AudiobookChapter, queue?: readonly AudiobookChapter[]): Promise<void> {
    if (queue?.length) this.setQueue(queue);
    if (this.playingRequest) return this.playingRequest;
    this.playingRequest = this.released(chapter, false).finally(() => { this.playingRequest = null; }); return this.playingRequest;
  }
  /** The free plan's audiobook rule, per chapter, set by the app (see AudiobookAccess); null: nothing is asked. */
  public access: AudiobookAccessCheck | null = null;
  /** The folders before and after the current one, set by the screen (see AudiobookContents). */
  public contents: AudiobookContents | null = null;
  /** A chapter reached by itself that needs a video while the app was not on screen: asked on return. */
  private waiting: AudiobookChapter | null = null;
  /** A chapter not released yet asks first, before it plays - never in the middle of one. */
  private async released(chapter: AudiobookChapter, automatic: boolean): Promise<void> {
    const release = this.access && !chapter.localUri ? await this.access.open(chapter, { automatic }) : null;
    if (release && !release.allowed) {
      // Paused at the transition: the chapter shows, ready; nothing plays until the person chooses.
      if (automatic) { this.waiting = release.deferred ? chapter : null; this.showWaiting(chapter); }
      return;
    }
    this.waiting = null;
    try { await this.begin(chapter); }
    catch (error) { await release?.done(false); throw error; }
    await release?.done(true);
  }
  /** The chapter the player stopped before, on screen and paused, its position kept. */
  private showWaiting(chapter: AudiobookChapter): void {
    const index = this.queue.findIndex(value => value.id === chapter.id);
    if (this.nativeActive) void this.native?.pause().catch(() => undefined); else this.audio.pause();
    this.active = chapter;
    this.update({ chapter, playing: false, cueing: false, downloading: false, loading: false, progress: null, position: 0, duration: 0, queueIndex: index, queueLength: this.queue.length, error: undefined });
  }
  /** Back on screen with a chapter waiting for the person's choice: asked now (still never a video by itself). */
  private resumeWaiting(): void {
    const chapter = this.waiting; if (!chapter || this.disposed || this.playingRequest) return;
    this.waiting = null; void this.play(chapter).catch(() => undefined);
  }
  /** At the end of a chapter: the next one of the same folder, if the person may hear it now. */
  private async advance(): Promise<void> {
    const index = this.queue.findIndex(value => value.id === this.active?.id), following = index >= 0 ? this.queue[index + 1] : undefined;
    // The last chapter of the folder ended: the audiobook is finished (ShareInvite may offer to share it).
    if (!following && index >= 0 && !this.playingRequest) this.finished();
    if (!following || this.playingRequest) return;
    this.playingRequest = this.released(following, true).finally(() => { this.playingRequest = null; }); return this.playingRequest;
  }
  private finishedKey: string | null = null;
  private finished(): void {
    const chapter = this.active; if (!chapter) return;
    const key = `${collectionIdOf(chapter)}:${chapter.id}`;
    if (this.finishedKey === key) return;
    this.finishedKey = key;
    const detail: AudiobookFinishedDetail = { id: collectionIdOf(chapter), title: chapter.folderPath[chapter.folderPath.length - 1] || chapter.collection, chapters: [...this.queue], cover: this.state.artwork ?? undefined };
    globalThis.dispatchEvent?.(new CustomEvent<AudiobookFinishedDetail>(AUDIOBOOK_FINISHED_EVENT, { detail }));
  }
  public pause(): void {
    this.cueGeneration += 1; this.nativeCueing = false; this.update({ cueing: false });
    if (this.nativeActive) void this.native?.pause().catch(() => undefined); else this.audio.pause();
  }
  /** Avançar: the next chapter of this folder; after its last one, the first content of the next folder. */
  public async next(): Promise<void> {
    const next = queuedNext(this.queue, this.active?.id);
    if (next) {
      // Within what the native player holds it moves by itself; past it (a chapter that asks first), play().
      if (this.nativeActive && this.native && this.state.queueIndex >= 0 && this.state.queueIndex < this.state.queueLength - 1) { this.cueGeneration += 1; this.nativeCueing = false; await this.native.next(); return; }
      await this.play(next); return;
    }
    const target = this.active ? await this.contents?.after(this.active).catch(() => null) : null;
    if (target) await this.play(target.chapter, target.queue);
  }
  /** Voltar: the previous chapter; at the start of a folder's first one, the content of the folder before. */
  public async previous(): Promise<void> {
    const previous = queuedPrevious(this.queue, this.active?.id);
    if (!previous && this.state.position <= 3) {
      const target = this.active ? await this.contents?.before(this.active).catch(() => null) : null;
      if (target) { await this.play(target.chapter, target.queue); return; }
    }
    if (this.nativeActive && this.native) { this.cueGeneration += 1; this.nativeCueing = false; await this.native.previous(); return; }
    if (previous) await this.play(previous); else this.seek(0);
  }
  public setSpeed(speed: number): void {
    const safe = [0.75, 1, 1.25, 1.5, 1.75, 2].includes(speed) ? speed : 1; this.audio.playbackRate = safe; this.update({ speed: safe });
    if (this.nativeActive) void this.native?.setSpeed({ speed: safe }).catch(() => undefined);
  }
  public seekBy(seconds: number): void {
    if (this.nativeActive) { if (!this.state.duration) return; this.update({ position: clamp(this.state.position + seconds, 0, this.state.duration) }); void this.native?.seekBy({ deltaMs: Math.round(seconds * 1000) }).catch(() => undefined); return; }
    if (!Number.isFinite(this.audio.duration)) return; this.audio.currentTime = clamp(this.audio.currentTime + seconds, 0, this.audio.duration);
  }
  public seek(position: number): void {
    if (this.nativeActive) { if (!this.state.duration) return; const target = clamp(position, 0, this.state.duration); this.update({ position: target }); void this.native?.seekTo({ positionMs: Math.round(target * 1000) }).catch(() => undefined); return; }
    if (!Number.isFinite(this.audio.duration)) return; this.audio.currentTime = clamp(position, 0, this.audio.duration);
  }
  /** A local file was removed: if it is in the player's queue, the player lets go of that queue. */
  public async forget(chapterId: string): Promise<void> {
    if (!this.queue.some(value => value.id === chapterId) && this.active?.id !== chapterId) return;
    this.queue.forEach(value => this.forgotten.add(value.id)); this.forgotten.add(chapterId);
    this.cueGeneration += 1; this.active = null; this.queue = []; this.nativeLoaded = null; this.nativeCueing = false; this.audio.pause();
    if (this.nativeActive) { this.nativeActive = false; await this.native?.stop?.().catch(() => undefined); }
    this.update({ chapter: null, playing: false, cueing: false, downloading: false, loading: false, progress: null, position: 0, duration: 0, queueIndex: -1, queueLength: 0, error: undefined, artwork: null });
  }
  /** Closes this screen's player. A chapter in the native player goes on: it belongs to the
   *  notification from then on, and is stopped there. */
  public dispose(): void { if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility); this.disposed = true; this.cueGeneration += 1; this.audio.pause(); this.audio.removeAttribute("src"); this.revoke(); this.listeners.clear(); void this.nativeListener?.remove(); this.nativeListener = null; this.drive.dispose(); }
  private setQueue(chapters: readonly AudiobookChapter[]): void { this.queue = [...chapters]; const index = this.queue.findIndex(value => value.id === this.active?.id); if (!this.nativeActive) this.update({ queueIndex: index, queueLength: this.queue.length }); }
  private async begin(chapter: AudiobookChapter): Promise<void> {
    if (this.native) {
      try { await this.startNative(chapter, false); return; }
      catch (error) { this.nativeActive = false; if (chapter.localUri) { this.update({ cueing: false, error: tr("audio.error.file") }); throw error; } /* The page's own player below downloads the chapter instead. */ }
    }
    await this.start(chapter);
  }
  /** The chapter's whole queue goes to the native player, so the notification can move between
   *  chapters on its own; it starts where the chapter was left. */
  private async startNative(chapter: AudiobookChapter, privateSession: boolean): Promise<void> {
    const native = this.native!;
    this.forgotten.clear();
    this.cueGeneration += 1; this.audio.pause(); this.audio.removeAttribute("src"); this.revoke();
    // The chapter playing now stops at once; its last events are not this chapter's.
    if (this.nativeActive) void native.pause().catch(() => undefined);
    this.active = chapter; this.nativeActive = true; this.nativeCueing = true; this.nativeOpening = chapter.id;
    const whole = this.queue.some(value => value.id === chapter.id) ? this.queue : [chapter], index = whole.findIndex(value => value.id === chapter.id);
    // The native player gets the chapters that may play one after another; it stops at the transition to
    // the first one that needs a video (see AudiobookAccess), never in the middle of one.
    const playable = this.access ? Math.max(1, await this.access.playable(whole, index).catch(() => 1)) : whole.length - index;
    const queue = whole.slice(0, index + playable);
    this.update({ chapter, playing: false, downloading: false, cueing: true, loading: false, artwork: this.artworks.get(chapter.id) ?? null, progress: null, position: 0, duration: 0, queueIndex: index, queueLength: queue.length, error: undefined });
    // A queue of the phone's own files needs neither Drive nor a connection.
    const access = queue.every(value => value.localUri) ? null : await this.drive.mediaAccess(privateSession).catch(() => null);
    if (!access && !queue.every(value => value.localUri)) { this.nativeActive = false; this.nativeCueing = false; this.nativeOpening = null; throw new Error("DRIVE_MEDIA_UNAVAILABLE"); }
    const items = queue.map(value => { if (value.localUri) return nativeItem(value, value.localUri, {}); const file = access!.file({ id: value.fileId, resourceKey: value.resourceKey }); return nativeItem(value, file.uri, file.headers); });
    const positionMs = Math.round(resumeAt(await this.progress.get(chapter.id).catch(() => null)) * 1000);
    this.lastPersist = Date.now();
    const open = () => native.open({ items, index, positionMs, speed: this.state.speed, play: false, headers: access?.headers ?? {} }).then(() => { this.nativeLoaded = chapter.id; }).finally(() => { if (this.nativeOpening === chapter.id) this.nativeOpening = null; });
    await this.cueNative(chapter.id, open);
  }
  /** Same tone-arm wait as the page's player: the chapter is loaded meanwhile, and starts once
   *  the arm reaches the record. */
  private async cueNative(chapterId: string, prepare?: () => Promise<unknown>): Promise<void> {
    const generation = ++this.cueGeneration;
    this.nativeCueing = true; this.update({ playing: false, cueing: true, error: undefined });
    await Promise.all([prepare?.(), new Promise<void>(resolve => window.setTimeout(resolve, 560))]);
    if (generation !== this.cueGeneration || this.active?.id !== chapterId) return;
    this.nativeCueing = false;
    await this.native!.play();
  }
  private nativeState(value: NativeAudiobookState): void {
    // The last events of a queue let go of (forget) are on their way; they bring nothing back.
    if (value.id && this.forgotten.has(value.id)) return;
    if (!this.nativeActive) {
      // A chapter left playing (or paused) in the notification when this screen was opened.
      if (!value.id || !value.count || value.idle) return;
      this.nativeActive = true;
    }
    if (this.nativeOpening && value.id !== this.nativeOpening) return;
    const known = value.id ? this.queue.find(item => item.id === value.id) ?? (this.active?.id === value.id ? this.active : parseChapter(value.chapter)) : null;
    const chapter = known ?? this.active;
    if (value.id) this.nativeLoaded = value.id;
    if (value.id && value.artwork) {
      // Embedded covers arrive as data URLs; only the last few chapters' are kept.
      this.artworks.delete(value.id); this.artworks.set(value.id, value.artwork);
      if (this.artworks.size > 4) this.artworks.delete(this.artworks.keys().next().value!);
    }
    if (chapter && chapter.id !== this.active?.id) {
      // The notification, a headset or the end of a chapter moved on: resume where that one was left.
      this.active = chapter; this.lastPersist = Date.now(); void this.resumeNativeChapter(chapter.id, value);
      // Reached within what was counted as covered: released without asking. If the balance was spent
      // meanwhile (another phone), it pauses at the start of the chapter and waits for the person.
      if (this.access && !chapter.localUri) void this.access.claim(chapter).then(ok => { if (!ok && this.active?.id === chapter.id) void this.released(chapter, true); }).catch(() => undefined);
    }
    const wasPlaying = this.state.playing;
    this.update({ chapter, playing: value.playing, cueing: this.nativeCueing || (value.buffering && value.playWhenReady), loading: !this.nativeCueing && value.buffering && value.playWhenReady, artwork: chapter ? this.artworks.get(chapter.id) ?? null : null, downloading: false, progress: null,
      position: value.positionMs / 1000, duration: value.durationMs / 1000, speed: value.speed || this.state.speed, queueIndex: value.index, queueLength: value.count,
      error: value.error ? tr("audio.error.chapterNow") : undefined });
    if (value.id && (value.durationMs > 0 || value.positionMs > 0)) void this.persistNative(value, (wasPlaying && !value.playing) || value.ended);
    // The native queue ended before the folder did: the next chapter asks first (the transition).
    if (value.ended && value.id && value.index >= value.count - 1 && this.endedAt !== value.id) { this.endedAt = value.id; void this.advance().catch(() => undefined); }
    if (!value.ended) this.endedAt = null;
    if (value.error && chapter) void this.recoverNative(chapter, value.error);
  }
  private async resumeNativeChapter(chapterId: string, value: NativeAudiobookState): Promise<void> {
    if (value.positionMs > 1_000) return;
    const at = resumeAt(await this.progress.get(chapterId).catch(() => null));
    if (at > 0 && this.active?.id === chapterId) await this.native?.seekTo({ positionMs: Math.round(at * 1000) }).catch(() => undefined);
  }
  /** A chapter Drive refused publicly is retried with the private session already granted; one
   *  the native player cannot read at all falls back to the page's own player, once. */
  private async recoverNative(chapter: AudiobookChapter, error: string): Promise<void> {
    // A file on the device has no other copy to fall back on: the error on screen is the answer.
    if (chapter.localUri) return;
    if (this.nativeRetried.has(chapter.id)) return; this.nativeRetried.add(chapter.id);
    console.warn(JSON.stringify({ event: "AUDIOBOOK_NATIVE_ERROR", error }));
    if (error === "ERROR_CODE_IO_BAD_HTTP_STATUS" && this.drive.privateSessionReady) { await this.startNative(chapter, true).catch(() => undefined); return; }
    // Offline, a chapter downloaded earlier by the page's player is still there to be heard.
    const offlineCopy = error.startsWith("ERROR_CODE_IO_NETWORK") && !!(await this.files.get(chapter.id).catch(() => null));
    if (offlineCopy || error.startsWith("ERROR_CODE_PARSING") || error.startsWith("ERROR_CODE_DECODING") || error.startsWith("ERROR_CODE_DECODER") || error.startsWith("ERROR_CODE_AUDIO_TRACK")) {
      await this.native?.pause().catch(() => undefined); this.nativeActive = false; await this.start(chapter).catch(() => undefined);
    }
  }
  private async persistNative(value: NativeAudiobookState, force: boolean): Promise<void> {
    const now = Date.now(); if (!force && now - this.lastPersist < 5_000) return; this.lastPersist = now;
    await this.progress.save({ audiobookId: value.id!, positionSeconds: value.positionMs / 1000, durationSeconds: value.durationMs / 1000 || undefined, updatedAt: new Date().toISOString() }).catch(() => undefined);
  }
  private async start(chapter: AudiobookChapter): Promise<void> {
    this.cueGeneration += 1; this.audio.pause(); this.revoke(); this.active = chapter; this.nativeActive = false; const index = this.queue.findIndex(value => value.id === chapter.id); this.update({ chapter, playing: false, downloading: false, cueing: false, progress: null, position: 0, duration: 0, queueIndex: index, queueLength: this.queue.length, error: undefined });
    let blob = await this.files.get(chapter.id);
    if (!blob) {
      this.update({ downloading: true, cueing: false, progress: 0 }); const signal = new AbortController().signal;
      try { const file = await this.drive.downloadAudio({ id: chapter.fileId, name: chapter.name, mimeType: chapter.mimeType, size: chapter.size, modifiedTime: chapter.modifiedTime, resourceKey: chapter.resourceKey } satisfies GoogleLibraryFile, signal, value => this.update({ progress: value })); blob = file; await this.files.save(chapter.id, file); }
      catch (error) { this.update({ downloading: false, cueing: false, progress: null, error: message(error) }); throw error; }
    }
    this.url = URL.createObjectURL(blob); this.audio.src = this.url; this.audio.playbackRate = this.state.speed; this.audio.load(); this.update({ downloading: false, progress: null });
    await this.cueAndPlay(chapter.id);
  }
  /** Gives the tone arm enough time to reach the record before audio and rotation start. */
  private async cueAndPlay(chapterId: string): Promise<void> {
    const generation = ++this.cueGeneration;
    this.update({ playing: false, cueing: true, error: undefined });
    await new Promise<void>(resolve => window.setTimeout(resolve, 560));
    if (generation !== this.cueGeneration || this.active?.id !== chapterId) return;
    this.update({ cueing: false });
    await this.audio.play().catch(error => { this.update({ cueing: false, error: tr("audio.error.blocked") }); throw error; });
  }
  private async resumeSavedPosition(): Promise<void> {
    const chapter = this.active; if (!chapter || chapter.id !== this.active?.id) return;
    const saved = await this.progress.get(chapter.id); if (!saved || saved.positionSeconds <= 0 || !Number.isFinite(this.audio.duration)) return;
    this.audio.currentTime = clamp(saved.positionSeconds, 0, Math.max(0, this.audio.duration - .25)); this.update({ position: this.audio.currentTime });
  }
  private async persist(force: boolean): Promise<void> {
    const chapter = this.active; if (!chapter || !Number.isFinite(this.audio.currentTime)) return;
    const now = Date.now(); if (!force && now - this.lastPersist < 5_000) return;
    this.lastPersist = now; await this.progress.save({ audiobookId: chapter.id, positionSeconds: finite(this.audio.currentTime), durationSeconds: finite(this.audio.duration) || undefined, updatedAt: new Date().toISOString() }).catch(() => undefined);
  }
  private update(change: Partial<AudiobookPlayerState>): void { this.state = { ...this.state, ...change }; this.listeners.forEach(listener => listener(this.state)); }
  private revoke(): void { if (this.url) URL.revokeObjectURL(this.url); this.url = null; }
}
function finite(value: number): number { return Number.isFinite(value) ? value : 0; }
function clamp(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }
function message(error: unknown): string { return error instanceof Error && error.message ? error.message : tr("audio.error.download"); }
/** Where a chapter starts again: where it was left, or from the top once it was heard to the end. */
/** Where Avançar and Voltar go past the first or last chapter of a folder (set by the audiobooks screen). */
export interface AudiobookTarget { chapter: AudiobookChapter; queue: readonly AudiobookChapter[]; title: string }
export interface AudiobookContents {
  /** The next folder with chapters after this chapter's, in the shelf's order (same source); null at the end. */
  after(chapter: AudiobookChapter): Promise<AudiobookTarget | null>;
  /** The folder with chapters before it; null at the start. */
  before(chapter: AudiobookChapter): Promise<AudiobookTarget | null>;
}
export function resumeAt(saved: { positionSeconds: number; durationSeconds?: number } | null): number {
  if (!saved || !(saved.positionSeconds > 0)) return 0;
  return saved.durationSeconds && saved.positionSeconds >= saved.durationSeconds - 2 ? 0 : saved.positionSeconds;
}
/** A chapter for the native queue: the Drive URL and headers, with what the notification shows. */
export function nativeItem(chapter: AudiobookChapter, uri: string, headers: Record<string, string>): NativeAudiobookItem {
  const artwork = chapter.coverUrl ?? chapter.thumbnailUrl;
  return { id: chapter.id, uri, title: chapter.title, collection: chapter.collection, headers, chapter: JSON.stringify(chapter), ...(artwork?.startsWith("https://") ? { artworkUri: artwork } : {}) };
}
function parseChapter(value: string | null): AudiobookChapter | null {
  if (!value) return null;
  try { const chapter = JSON.parse(value) as AudiobookChapter; return typeof chapter?.id === "string" && typeof chapter.fileId === "string" ? chapter : null; } catch { return null; }
}
/** Pure helpers keep queue navigation testable without a browser audio implementation. */
export function queuedNext(queue: readonly AudiobookChapter[], currentId?: string): AudiobookChapter | undefined { const index = queue.findIndex(value => value.id === currentId); return index >= 0 ? queue[index + 1] : undefined; }
export function queuedPrevious(queue: readonly AudiobookChapter[], currentId?: string): AudiobookChapter | undefined { const index = queue.findIndex(value => value.id === currentId); return index > 0 ? queue[index - 1] : undefined; }
