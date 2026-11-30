import { LumeoAds } from "./NativeMonetization";
import { NativeNetworkDiagnostics } from "../services/NativeNetworkDiagnostics";
import type { PremiumManager } from "./PremiumManager";

/** download: a book from the person's Drive folders; link: a Google Drive link; local: a file from the
 *  device; audio: an audiobook chapter from the person's Drive folders (its Drive file). */
export type RewardKind = "download" | "link" | "local" | "audio";
export interface AdCreditStatus { premium: boolean; downloadCredits?: number; linkCredits?: number; linksUsed?: number; linkLimit?: number; linksLeft?: number; ok?: boolean; reason?: "NO_CREDIT" | "LIMIT" | "BUSY" | null;
  /** Device imports: finished so far, a video's release not used yet, whether the next one is free. */
  localImports?: number; localCredits?: number; localNextFree?: boolean;
  /** When one more link fits again (ISO): the oldest link of the 30-day window leaves it then. */
  linksRenewAt?: string | null;
  /** A link the account already imported (on any device): it costs nothing again. */
  free?: boolean;
  /** Audiobook chapters released so far, free ones left, releases from videos not used yet, and the rule (3 free, then 3 per video). */
  audioChaptersUnlocked?: number; audioChaptersFreeLeft?: number; audioCredits?: number; audioChaptersFree?: number; audioChaptersPerVideo?: number; }
/** One download or import under way: its credit is spent when it works and comes back when it does not. */
export interface UsageHold { commit(): Promise<void>; release(): Promise<void>;
  /** The balance when this was granted (free plan): what the screen can show, e.g. downloads still released. */
  status?: AdCreditStatus; }
export const NO_HOLD: UsageHold = { commit: async () => undefined, release: async () => undefined };

export interface RewardServer {
  status(): Promise<AdCreditStatus>;
  start(kind: RewardKind): Promise<AdCreditStatus & { ticket?: string; userTag?: string }>;
  confirm(ticket: string): Promise<{ credited: boolean }>;
  reserve(kind: RewardKind, id: string): Promise<AdCreditStatus>;
  commit(id: string): Promise<unknown>;
  release(id: string): Promise<unknown>;
  /** The right to the next device import offline, given while online when that import is the free one. */
  offlineGrant?(): Promise<{ grant: string | null; useBy?: string | null; premium?: boolean; reason?: string }>;
  /** The grant was used for this import: counted once, by this account. */
  redeemGrant?(grant: string, id: string): Promise<{ ok: boolean; already?: boolean; reason?: string }>;
  /** A grant this phone did not use in time: its free turn goes back to the account. */
  releaseGrant?(grant: string): Promise<unknown>;
}
export type RewardPromptChoice = "watch" | "premium" | "later";
export type RewardNotice = "notCompleted" | "unavailable" | "pending" | "serverFailed" | "busy" | "offline";
export interface RewardPrompts {
  /** The person decides: a video is never started without asking. */
  offerVideo(kind: RewardKind, status: AdCreditStatus): Promise<RewardPromptChoice>;
  limitReached(status: AdCreditStatus): Promise<void>;
  notice(notice: RewardNotice): Promise<void>;
  /** The video is being fetched; the returned function closes the message. */
  working(): () => void;
  openPremium(): void;
}
export interface RewardedVideos {
  ensureReady(): Promise<boolean>;
  show(ticket: string, userTag: string): Promise<{ earned: boolean }>;
}
export interface PendingStore { load(): string[]; save(ids: readonly string[]): void; }
/** An offline grant kept on this phone: the account it was given to, until when it may be used, and
 *  the import it was used for while it waits to be reported. */
export interface OfflineGrant { grant: string; useBy: string; account: string; usedBy?: string; }
export interface GrantStore { load(): OfflineGrant | null; save(value: OfflineGrant | null): void; }
export interface RewardGateOptions {
  grants?: GrantStore;
  /** The Lumeo account signed in now (its Firebase uid), or null. */
  account?: () => Promise<string | null>;
  now?: () => number;
}

const PENDING_KEY = "lumeo.monetization.pendingCommits", GRANT_KEY = "lumeo.monetization.offlineGrant";
const browserGrants: GrantStore = {
  load: () => { try { const value = JSON.parse(localStorage.getItem(GRANT_KEY) ?? "null") as OfflineGrant | null; return value && typeof value.grant === "string" && typeof value.account === "string" ? value : null; } catch { return null; } },
  save: value => { try { if (value) localStorage.setItem(GRANT_KEY, JSON.stringify(value)); else localStorage.removeItem(GRANT_KEY); } catch { /* no grant then: offline imports wait for a connection */ } },
};
/** No connection (or no sign-in token offline): the server could not be asked, which is not a refusal. */
export function isOffline(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? "", message = (error as { message?: string } | null)?.message ?? "";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return (code === "UNAVAILABLE" && /NETWORK/.test(message)) || /TOKEN_UNAVAILABLE/.test(message);
}
const browserPending: PendingStore = {
  load: () => { try { const value = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]") as unknown; return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []; } catch { return []; } },
  save: ids => { try { localStorage.setItem(PENDING_KEY, JSON.stringify(ids)); } catch { /* the hold expires by itself */ } },
};

/**
 * The free plan's video rules on the device. What is allowed is decided on the server, per account:
 * this asks, shows the video the person chose to watch and keeps the credit honest. Without ads in
 * the build (`required` false) there is no way to earn a video, so nothing is ever blocked.
 */
export class RewardGate {
  /** Set by the app at startup; until then, and in tests of other screens, nothing is gated. */
  public static current = new RewardGate(false, null, null, null, null);

  public constructor(private readonly required: boolean, private readonly premium: Pick<PremiumManager, "premium" | "refresh"> | null,
    private readonly server: RewardServer | null, private readonly videos: RewardedVideos | null, private readonly prompts: RewardPrompts | null,
    private readonly pending: PendingStore = browserPending, private readonly newId: () => string = () => crypto.randomUUID(),
    private readonly wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
    options: RewardGateOptions = {}) {
    this.grants = options.grants ?? browserGrants; this.account = options.account ?? (async () => null); this.now = options.now ?? Date.now;
  }
  private readonly grants: GrantStore;
  private readonly account: () => Promise<string | null>;
  private readonly now: () => number;

  /** May this download or import start? Null when not; otherwise commit or release what it returns.
   *  A link names its Google Drive folder (`key`): the server charges each folder once per account.
   *  An audiobook chapter names its Drive file: released once per account, whatever folder it is in. */
  public async hold(kind: RewardKind, key?: string): Promise<UsageHold | null> {
    if (!this.required || !this.server || !this.videos || !this.prompts || this.premium?.premium) return NO_HOLD;
    // A free turn this phone was granted (offline or not) is used first, then reported.
    if (kind === "local") { const granted = await this.grantedTurn(); if (granted) return granted; }
    const id = kind === "link" && key ? `link:${key}` : kind === "audio" && key ? `audio:${key}` : kind === "local" ? `local:${this.newId()}` : this.newId();
    let status: AdCreditStatus;
    try { status = await this.server.reserve(kind, id); }
    catch (error) { await this.prompts.notice(isOffline(error) ? "offline" : "serverFailed"); return null; }
    if (status.premium) { void this.premium?.refresh(); return NO_HOLD; }
    if (status.ok) return this.usage(id, status);
    if (status.reason === "LIMIT") { await this.prompts.limitReached(status); return null; }
    if (status.reason === "BUSY") { await this.prompts.notice("busy"); return null; }
    if (!await this.earn(kind, status)) return null;
    try { status = await this.server.reserve(kind, id); }
    catch (error) { await this.prompts.notice(isOffline(error) ? "offline" : "serverFailed"); return null; }
    if (status.premium) return NO_HOLD;
    if (status.ok) return this.usage(id, status);
    if (status.reason === "LIMIT") await this.prompts.limitReached(status); else await this.prompts.notice("pending");
    return null;
  }

  /**
   * The same as hold(), but never asks anything: what the account's balance covers is taken, anything
   * else is a plain no. For a chapter the native player reached by itself (within what was already
   * counted as covered): never a prompt in the middle of listening.
   */
  public async holdIfAvailable(kind: RewardKind, key: string): Promise<UsageHold | null> {
    if (!this.required || !this.server || this.premium?.premium) return NO_HOLD;
    const id = kind === "link" ? `link:${key}` : kind === "audio" ? `audio:${key}` : key;
    const status = await this.server.reserve(kind, id).catch(() => null);
    if (!status) return null;
    if (status.premium) return NO_HOLD;
    return status.ok ? this.usage(id, status) : null;
  }

  /** Audiobook chapters the account may still start without a video (free ones and video releases).
   *  Infinity when nothing is limited (no video rules in this build, or Premium); 0 when it cannot be asked. */
  public async audioBalance(): Promise<number> {
    if (!this.required || !this.server || this.premium?.premium) return Number.POSITIVE_INFINITY;
    const status = await this.server.status().catch(() => null);
    if (!status) return 0;
    if (status.premium) return Number.POSITIVE_INFINITY;
    return Math.max(0, (status.audioChaptersFreeLeft ?? 0) + (status.audioCredits ?? 0));
  }

  /** Confirms what finished before the app was closed, so restarting never gets a download for free;
   *  reports an offline import, and asks for the next offline grant while there is a connection. */
  public async flush(): Promise<void> {
    if (!this.server) return;
    for (const id of this.pending.load()) await this.server.commit(id).then(() => this.forget(id), () => undefined);
    await this.redeemGrant();
    await this.prepareOffline();
  }

  /**
   * While online, and only when the next device import is the free one, the server gives this phone a
   * single-use grant for it (and the free turn is kept for this phone: another device's next import
   * needs a video). Nothing happens for Premium, without a sign-in, or with a grant already here.
   */
  public async prepareOffline(): Promise<void> {
    if (!this.required || !this.server?.offlineGrant || this.premium?.premium) return;
    const stored = this.grants.load();
    if (stored && !stored.usedBy && Date.parse(stored.useBy) <= this.now()) {
      // Not used in time: its turn goes back to the account.
      if (await this.server.releaseGrant?.(stored.grant).then(() => true, () => false)) this.grants.save(null);
      return;
    }
    if (stored) return;
    const account = await this.account(); if (!account) return;
    const answer = await this.server.offlineGrant().catch(() => null);
    if (answer?.grant && answer.useBy) this.grants.save({ grant: answer.grant, useBy: answer.useBy, account });
  }

  /** The free turn granted to this phone: for the account it was given to, before it expires, once. */
  private async grantedTurn(): Promise<UsageHold | null> {
    const stored = this.grants.load();
    if (!stored || stored.usedBy || !(Date.parse(stored.useBy) > this.now())) return null;
    if (await this.account() !== stored.account) return null;
    const id = `local:${this.newId()}`;
    return { status: { premium: false, ok: true, free: true, localNextFree: true },
      commit: async () => { this.grants.save({ ...stored, usedBy: id }); await this.redeemGrant(); },
      // Nothing was spent: the same grant serves the next try.
      release: async () => undefined };
  }

  /** Reports an import made with the grant. Kept until the server answers (offline: on the next start). */
  private async redeemGrant(): Promise<void> {
    const stored = this.grants.load();
    if (!stored?.usedBy || !this.server?.redeemGrant) return;
    let answered = false;
    try { await this.server.redeemGrant(stored.grant, stored.usedBy); answered = true; } catch (error) { if (!isOffline(error)) answered = true; }
    if (!answered) return;
    // Counted (or refused: then there is nothing left to report either). The next grant, if the turn is free.
    this.grants.save(null);
    await this.prepareOffline();
  }

  private usage(id: string, status?: AdCreditStatus): UsageHold {
    return { status,
      commit: async () => {
        // Written first: if the app is closed here, the next start still spends the credit.
        this.pending.save([...this.pending.load().filter(value => value !== id), id]);
        await this.server!.commit(id).then(() => this.forget(id), () => undefined);
        // After a device import the next one may be the free one: ready for it offline.
        if (id.startsWith("local:")) await this.prepareOffline();
      },
      release: async () => { this.forget(id); await this.server!.release(id).catch(() => undefined); },
    };
  }
  private forget(id: string): void { this.pending.save(this.pending.load().filter(value => value !== id)); }

  private async earn(kind: RewardKind, status: AdCreditStatus): Promise<boolean> {
    const prompts = this.prompts!, server = this.server!, videos = this.videos!;
    const choice = await prompts.offerVideo(kind, status);
    // Each step in Android's log (adb logcat -s LumeoDownload): the choice and what the video did.
    NativeNetworkDiagnostics.log("REWARD_VIDEO_OFFER", { kind, choice, left: status.linksLeft ?? null });
    if (choice === "premium") prompts.openPremium();
    if (choice !== "watch") return false;
    const done = prompts.working();
    try {
      if (!await videos.ensureReady()) { done(); NativeNetworkDiagnostics.log("REWARD_VIDEO_RESULT", { kind, result: "sdk_not_ready" }); await prompts.notice("unavailable"); return false; }
      const started = await server.start(kind);
      if (started.premium) { done(); void this.premium?.refresh(); return true; }
      if (!started.ticket) { done(); await prompts.notice("serverFailed"); return false; }
      const { earned } = await videos.show(started.ticket, started.userTag ?? "");
      NativeNetworkDiagnostics.log("REWARD_VIDEO_RESULT", { kind, result: earned ? "earned" : "closed_early" });
      if (!earned) { done(); await prompts.notice("notCompleted"); return false; }
      // Google's signed confirmation takes a few seconds. If it is late the credit is not lost: it
      // arrives on the account all the same, and the next attempt finds it.
      for (let attempt = 0; attempt < 8; attempt++) {
        if ((await server.confirm(started.ticket)).credited) { done(); return true; }
        await this.wait(1500);
      }
      done(); await prompts.notice("pending"); return false;
    } catch (error) {
      done();
      const code = (error as { code?: string })?.code ?? "";
      NativeNetworkDiagnostics.log("REWARD_VIDEO_RESULT", { kind, result: "error", code: code || "unknown" });
      if (code === "RESOURCE_EXHAUSTED") { await prompts.limitReached(await server.status().catch(() => status)); return false; }
      // No video can be credited now (the server is not configured for it): the same as no video.
      // The video could not load for lack of a connection; another one is still under way; no video now.
      if (code === "REWARDED_BUSY") { await prompts.notice("busy"); return false; }
      await prompts.notice(isOffline(error) || code === "REWARDED_OFFLINE" ? "offline" : code.startsWith("REWARDED_") || code === "FAILED_PRECONDITION" ? "unavailable" : "serverFailed");
      return false;
    }
  }
}

export const nativeRewardServer: RewardServer = {
  status: () => LumeoAds.plugin.serverCall({ name: "getAdStatus", data: {} }) as Promise<AdCreditStatus>,
  start: kind => LumeoAds.plugin.serverCall({ name: "startReward", data: { kind } }) as Promise<AdCreditStatus & { ticket?: string; userTag?: string }>,
  confirm: ticket => LumeoAds.plugin.serverCall({ name: "confirmReward", data: { ticket } }) as Promise<{ credited: boolean }>,
  reserve: (kind, id) => LumeoAds.plugin.serverCall({ name: "reserveUsage", data: { kind, id } }) as Promise<AdCreditStatus>,
  commit: id => LumeoAds.plugin.serverCall({ name: "commitUsage", data: { id } }),
  release: id => LumeoAds.plugin.serverCall({ name: "releaseUsage", data: { id } }),
  offlineGrant: () => LumeoAds.plugin.serverCall({ name: "offlineGrant", data: {} }) as Promise<{ grant: string | null; useBy?: string | null; premium?: boolean; reason?: string }>,
  redeemGrant: (grant, id) => LumeoAds.plugin.serverCall({ name: "redeemGrant", data: { grant, id } }) as Promise<{ ok: boolean; already?: boolean; reason?: string }>,
  releaseGrant: grant => LumeoAds.plugin.serverCall({ name: "releaseGrant", data: { grant } }),
};
