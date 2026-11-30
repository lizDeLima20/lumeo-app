import { RewardGate } from "../monetization/RewardGate";
import type { AudiobookChapter } from "./AudiobookLibrary";

/**
 * The free plan's audiobook rule, per chapter (supabase/functions/_shared/rewardsService.ts): the first
 * 3 chapters from the person's own Drive folders are free, then one video releases the next 3. The
 * balance is the account's, so what is left carries on into the next folder. A chapter already released
 * - going back, hearing it again, on another device - is never charged again. MP3s added from the phone
 * are the person's own files: never counted.
 *
 * Nothing is ever asked in the middle of a chapter. The player only hands the native player the chapters
 * that may play one after another (playable): it stops at the transition to the first one that needs a
 * video, and that is when the person is asked - only with the app on screen; with the screen locked or
 * the app in the background it just waits, and asks when the person comes back.
 *
 * With no video rules in the build (no rewards=true) or with Premium, RewardGate lets everything through:
 * nothing here limits anything.
 */
export interface ChapterRelease { allowed: boolean; done(started: boolean): Promise<void>; /** Waiting for the app to be on screen to ask. */ deferred?: boolean }
export interface AudiobookAccessCheck {
  /** Before a chapter starts. `automatic`: the player reached it by itself at the end of the previous one. */
  open(chapter: AudiobookChapter, options?: { automatic?: boolean }): Promise<ChapterRelease>;
  /** How many chapters from `from` (that one included: it is the one starting) can play one after another with nothing asked. */
  playable(queue: readonly AudiobookChapter[], from: number): Promise<number>;
  /** A chapter the native player reached within that count: released without asking; false if the balance was spent meanwhile. */
  claim(chapter: AudiobookChapter): Promise<boolean>;
}
export interface ReleasedStore { load(account: string): string[]; save(account: string, chapters: readonly string[]): void }
export interface AudiobookAccessDependencies {
  /** The Lumeo account signed in now: what this phone remembers is per account. */
  account(): Promise<string | null>;
  /** Whether this chapter was listened to here before the rule: it stays open. */
  heardBefore(chapterIds: readonly string[]): Promise<boolean>;
  /** Whether the app is on screen now (a prompt is never shown otherwise). */
  visible?(): boolean;
  gate?: () => RewardGate;
  store?: ReleasedStore;
}

const ALLOWED: ChapterRelease = { allowed: true, done: async () => undefined };
const DENIED: ChapterRelease = { allowed: false, done: async () => undefined };
const DEFERRED: ChapterRelease = { allowed: false, deferred: true, done: async () => undefined };
const KEY = "lumeo.audio.chapters.released:";
const browserStore: ReleasedStore = {
  load: account => { try { const value = JSON.parse(localStorage.getItem(KEY + account) ?? "[]") as unknown; return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; } catch { return []; } },
  save: (account, chapters) => { try { localStorage.setItem(KEY + account, JSON.stringify(chapters)); } catch { /* the server still remembers it */ } },
};
const onScreen = (): boolean => typeof document === "undefined" || document.visibilityState !== "hidden";

/** What a chapter is counted by: its Drive file. A file from the phone is never counted (null). */
export function chapterKey(chapter: Pick<AudiobookChapter, "fileId" | "localUri">): string | null { return chapter.localUri ? null : chapter.fileId || null; }

export class AudiobookAccess implements AudiobookAccessCheck {
  private readonly store: ReleasedStore;
  private readonly gate: () => RewardGate;
  private readonly visible: () => boolean;
  public constructor(private readonly deps: AudiobookAccessDependencies) {
    this.store = deps.store ?? browserStore; this.gate = deps.gate ?? (() => RewardGate.current); this.visible = deps.visible ?? onScreen;
  }

  public async open(chapter: AudiobookChapter, options: { automatic?: boolean } = {}): Promise<ChapterRelease> {
    const key = chapterKey(chapter); if (!key) return ALLOWED;
    const account = await this.account();
    if (await this.open_(chapter, key, account)) return ALLOWED;
    // Reached by itself with the screen locked or the app behind another: it waits, nothing is shown.
    if (options.automatic && !this.visible()) return DEFERRED;
    const hold = await this.gate().hold("audio", key);
    if (!hold) return DENIED;
    return { allowed: true, done: async started => {
      if (!started) { await hold.release(); return; }
      await hold.commit(); this.remember(account, key);
    } };
  }

  public async playable(queue: readonly AudiobookChapter[], from: number): Promise<number> {
    if (from < 0 || from >= queue.length) return 0;
    const account = await this.account(), first = queue[from]!, firstKey = chapterKey(first);
    let balance = await this.gate().audioBalance().catch(() => 0), count = 1;
    // The chapter starting now takes its unit from the balance too, unless it was released before.
    if (firstKey && !await this.open_(first, firstKey, account)) balance -= 1;
    for (let index = from + 1; index < queue.length; index++) {
      const chapter = queue[index]!, key = chapterKey(chapter);
      if (!key || await this.open_(chapter, key, account)) { count++; continue; }
      if (balance < 1) break;
      balance--; count++;
    }
    return count;
  }

  public async claim(chapter: AudiobookChapter): Promise<boolean> {
    const key = chapterKey(chapter); if (!key) return true;
    const account = await this.account();
    if (await this.open_(chapter, key, account)) return true;
    const hold = await this.gate().holdIfAvailable("audio", key);
    if (!hold) return false;
    await hold.commit(); this.remember(account, key);
    return true;
  }

  /** Released before on this phone, or listened to here before the rule existed. */
  private async open_(chapter: AudiobookChapter, key: string, account: string): Promise<boolean> {
    if (this.store.load(account).includes(key)) return true;
    if (await this.deps.heardBefore([chapter.id]).catch(() => false)) { this.remember(account, key); return true; }
    return false;
  }
  private async account(): Promise<string> { return await this.deps.account().catch(() => null) ?? ""; }
  private remember(account: string, key: string): void {
    const known = this.store.load(account);
    if (!known.includes(key)) this.store.save(account, [...known, key]);
  }
}
