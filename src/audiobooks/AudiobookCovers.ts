import type { AudiobookChapter, AudiobookCollection } from "./AudiobookLibrary";

/**
 * The picture of a chapter, the same in the carousel, the chapter lists, the mini player and the record:
 *  1. the chapter's own cover - embedded in its file (read by the player while it plays, then kept) or
 *     Drive's thumbnail of the file itself;
 *  2. else its folder's cover, inherited from the folder above when a folder has none (coverIds);
 *  3. only then the Lumeo default (an empty answer: the caller draws its placeholder).
 * Images are read by their Drive file id and kept as small data URLs in the covers cache: a thumbnail
 * link from a listing expires in hours, which is what turned covers into the default one after a while.
 * Original files are never changed; a cached picture stays valid.
 */
export interface AudioCoverReader {
  /** An image file in Drive (a folder's cover) as a small data URL; null when it cannot be read. */
  image(fileId: string): Promise<string | null>;
  /** Drive's thumbnail of the chapter's own file; null when there is none. */
  own(chapter: AudiobookChapter): Promise<string | null>;
  /** Where embedded covers are kept between sessions. */
  cache: { get(key: string): Promise<string | null>; save(key: string, value: string): Promise<void> };
}

type Candidate = readonly [key: string, load: () => Promise<string | null>];

export class AudiobookCovers {
  private readonly art = new Map<string, string | null>();
  private readonly loading = new Map<string, Promise<string | null>>();
  private readonly listeners = new Set<() => void>();
  private announced = false;
  public constructor(private readonly reader: AudioCoverReader) {}

  public subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  /** The cover embedded in the chapter's file, as the player read it: the chapter's own, kept for good. */
  public remember(chapterId: string, dataUrl: string): void {
    const key = `embedded:${chapterId}`;
    if (!dataUrl || this.art.get(key) === dataUrl) return;
    this.art.set(key, dataUrl); void this.reader.cache.save(`audio-embedded:${chapterId}`, dataUrl).catch(() => undefined); this.changed();
  }

  /** The best picture known now for a chapter ("" when none yet: the Lumeo default). */
  public peek(chapter: AudiobookChapter): string {
    for (const [key] of this.candidates(chapter)) { const value = this.art.get(key); if (value) return value; }
    return "";
  }
  /** A folder's picture: its own cover or an inherited one, else the own cover of its first chapter that has one. */
  public peekCollection(collection: AudiobookCollection): string {
    for (const id of collection.coverIds ?? []) { const value = this.art.get(`image:${id}`); if (value) return value; }
    for (const chapter of collection.descendants ?? collection.chapters) { const value = this.art.get(`embedded:${chapter.id}`) || this.art.get(`own:${chapter.fileId}`); if (value) return value; }
    return "";
  }

  /** Looks for a chapter's picture, best first; stops at the first one found. */
  public request(chapter: AudiobookChapter): void { void this.walk(this.candidates(chapter)); }
  public requestCollection(collection: AudiobookCollection): void { void this.walk((collection.coverIds ?? []).map(id => this.imageCandidate(id))); }

  private candidates(chapter: AudiobookChapter): Candidate[] {
    if (chapter.localUri) return [[`embedded:${chapter.id}`, () => this.reader.cache.get(`audio-embedded:${chapter.id}`)]];
    return [
      [`embedded:${chapter.id}`, () => this.reader.cache.get(`audio-embedded:${chapter.id}`)],
      ...(chapter.ownThumbnail ? [[`own:${chapter.fileId}`, () => this.reader.own(chapter)] as Candidate] : []),
      ...(chapter.coverIds ?? []).map(id => this.imageCandidate(id)),
    ];
  }
  private imageCandidate(id: string): Candidate { return [`image:${id}`, () => this.reader.image(id)]; }

  private async walk(candidates: readonly Candidate[]): Promise<void> {
    for (const [key, load] of candidates) {
      if (this.art.get(key)) return;
      if (this.art.has(key)) continue;
      let pending = this.loading.get(key);
      if (!pending) { pending = load().catch(() => null); this.loading.set(key, pending); }
      const value = await pending; this.loading.delete(key);
      if (!this.art.has(key)) { this.art.set(key, value); if (value) this.changed(); }
      if (value) return;
    }
  }
  /** Many pictures arriving together are announced once per frame. */
  private changed(): void {
    if (this.announced) return; this.announced = true;
    const run = () => { this.announced = false; this.listeners.forEach(listener => listener()); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run); else setTimeout(run, 0);
  }
}
