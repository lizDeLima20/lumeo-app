import type { AdCreditStatus, RewardKind, RewardServer } from "./RewardGate";
import { MONETIZATION } from "./MonetizationConfig";

/**
 * TEST APKS ONLY (built with -PlumeoRewardDiagnostic=true, which Gradle refuses for a bundle): the
 * free plan's video rules played on the phone, so the whole flow can be tried with Google's test
 * rewarded video before the server (supabase/functions/rewards) is deployed. The same rules as the
 * server - one video per new link, 10 links per 30 days, a link charged once, MONETIZATION.rewardedDownloadsPerVideo downloads per video,
 * MONETIZATION.audioChaptersFree audiobook chapters free and then MONETIZATION.audioChaptersPerVideo per video, a
 * failed import gives its credit back - but kept in this device's storage and credited when the
 * SDK says the video was watched (the real server waits for Google's signed confirmation instead).
 * It is never used in a store build: nothing here is security.
 */
export const PREVIEW_QUOTA_WINDOW_MS = 30 * 86_400_000;
export const PREVIEW_LINK_LIMIT = 10, PREVIEW_DOWNLOADS_PER_VIDEO = MONETIZATION.rewardedDownloadsPerVideo;
interface State { audio: number; audiobooks: Record<string, { state: "held" | "committed"; paid: boolean }>; downloads: number; links: number; locals: number; localDone: number; charges: Array<{ id: string; at: number }>; imported: string[]; held: Record<string, { kind: RewardKind; month: string | null }>; tickets: Record<string, { kind: RewardKind; earned: boolean }> }
export interface PreviewStore { load(): string | null; save(value: string): void }
const browserStore = (key: string): PreviewStore => ({
  load: () => { try { return localStorage.getItem(key); } catch { return null; } },
  save: value => { try { localStorage.setItem(key, value); } catch { /* preview only */ } },
});

export class PreviewRewardServer implements RewardServer {
  public constructor(private readonly store: PreviewStore = browserStore("lumeo.rewards.preview"), private readonly now: () => number = Date.now,
    private readonly newTicket: () => string = () => crypto.randomUUID()) {}

  /** The video ended on the phone: in the preview the SDK's word credits it. */
  public markEarned(ticket: string): void { const state = this.state(); const found = state.tickets[ticket]; if (found) { found.earned = true; this.write(state); } }

  public async status(): Promise<AdCreditStatus> { return this.read(this.state()); }
  public async start(kind: RewardKind): Promise<AdCreditStatus & { ticket?: string; userTag?: string }> {
    const state = this.state(), status = this.read(state);
    if (kind === "link" && (status.linksUsed ?? 0) + state.links >= PREVIEW_LINK_LIMIT) throw Object.assign(new Error("MONTHLY_LINK_LIMIT"), { code: "RESOURCE_EXHAUSTED" });
    const ticket = this.newTicket(); state.tickets[ticket] = { kind, earned: false }; this.write(state);
    return { ...status, ticket, userTag: "preview" };
  }
  public async confirm(ticket: string): Promise<{ credited: boolean }> {
    const state = this.state(), found = state.tickets[ticket];
    if (!found?.earned) return { credited: false };
    delete state.tickets[ticket];
    if (found.kind === "download") state.downloads += PREVIEW_DOWNLOADS_PER_VIDEO; else if (found.kind === "local") state.locals += 1;
    else if (found.kind === "audio") state.audio += MONETIZATION.audioChaptersPerVideo; else state.links += 1;
    this.write(state); return { credited: true };
  }
  public async reserve(kind: RewardKind, id: string): Promise<AdCreditStatus> {
    const state = this.state();
    if (kind === "audio") {
      // A chapter released before (going back, hearing it again) is never charged again; the first ones are free.
      if (state.audiobooks[id]) return { ...this.read(state), ok: true, free: state.audiobooks[id]!.state === "committed" };
      const paid = Object.keys(state.audiobooks).length >= MONETIZATION.audioChaptersFree;
      if (paid && state.audio < 1) return { ...this.read(state), ok: false, reason: "NO_CREDIT" };
      if (paid) state.audio -= 1;
      state.audiobooks[id] = { state: "held", paid }; this.write(state); return { ...this.read(state), ok: true };
    }
    if (state.held[id]) return { ...this.read(state), ok: true };
    if (kind === "local") {
      // One device import at a time; whose turn it is depends only on finished ones (1st video, 2nd free...).
      if (Object.values(state.held).some(held => held.kind === "local")) return { ...this.read(state), ok: false, reason: "BUSY" };
      const paid = state.localDone % 2 === 0;
      if (paid && state.locals < 1) return { ...this.read(state), ok: false, reason: "NO_CREDIT" };
      if (paid) state.locals -= 1;
      state.held[id] = { kind, month: paid ? "paid" : null }; this.write(state); return { ...this.read(state), ok: true, free: !paid };
    }
    if (kind === "download") {
      if (state.downloads < 1) return { ...this.read(state), ok: false, reason: "NO_CREDIT" };
      state.downloads -= 1; state.held[id] = { kind, month: null }; this.write(state); return { ...this.read(state), ok: true };
    }
    if (state.imported.includes(id)) return { ...this.read(state), ok: true, free: true };
    if (this.recent(state).length >= PREVIEW_LINK_LIMIT) return { ...this.read(state), ok: false, reason: "LIMIT" };
    if (state.links < 1) return { ...this.read(state), ok: false, reason: "NO_CREDIT" };
    state.links -= 1; state.charges.push({ id, at: this.now() }); state.held[id] = { kind, month: null };
    this.write(state); return { ...this.read(state), ok: true };
  }
  public async commit(id: string): Promise<unknown> {
    const state = this.state(), book = state.audiobooks[id];
    if (book) { book.state = "committed"; this.write(state); return {}; }
    const held = state.held[id]; if (!held) return {};
    delete state.held[id]; if (held.kind === "link" && !state.imported.includes(id)) state.imported.push(id);
    if (held.kind === "local") state.localDone += 1;
    this.write(state); return {};
  }
  public async release(id: string): Promise<unknown> {
    const state = this.state(), book = state.audiobooks[id];
    if (book?.state === "held") { delete state.audiobooks[id]; if (book.paid) state.audio += 1; this.write(state); return {}; }
    const held = state.held[id]; if (!held) return {};
    delete state.held[id];
    if (held.kind === "download") state.downloads += 1;
    else if (held.kind === "local") { if (held.month === "paid") state.locals += 1; }
    else { state.links += 1; state.charges = state.charges.filter(charge => charge.id !== id); }
    this.write(state); return {};
  }

  /** Links charged in the last 30 days (imports under way included): the quota is a rolling window. */
  private recent(state: State): Array<{ id: string; at: number }> { return state.charges.filter(charge => this.now() - charge.at < PREVIEW_QUOTA_WINDOW_MS); }
  private state(): State {
    try { const value = JSON.parse(this.store.load() ?? "null") as State | null; if (value && typeof value === "object") return { ...PreviewRewardServer.empty(), ...value, charges: Array.isArray(value.charges) ? value.charges : [], audiobooks: value.audiobooks && typeof value.audiobooks === "object" ? value.audiobooks : {} }; } catch { /* fresh */ }
    return PreviewRewardServer.empty();
  }
  private static empty(): State { return { audio: 0, audiobooks: {}, downloads: 0, links: 0, locals: 0, localDone: 0, charges: [], imported: [], held: {}, tickets: {} }; }
  private write(state: State): void { this.store.save(JSON.stringify(state)); }
  private read(state: State): AdCreditStatus {
    const recent = this.recent(state), used = recent.length;
    // When the oldest link of the window leaves it: one more link fits again from then on.
    const renewsAt = used ? new Date(Math.min(...recent.map(charge => charge.at)) + PREVIEW_QUOTA_WINDOW_MS).toISOString() : null;
    const localHeld = Object.values(state.held).some(held => held.kind === "local");
    return { premium: false, downloadCredits: state.downloads, linkCredits: state.links, linksUsed: used, linkLimit: PREVIEW_LINK_LIMIT, linksLeft: Math.max(0, PREVIEW_LINK_LIMIT - used), linksRenewAt: renewsAt,
      localImports: state.localDone, localCredits: state.locals, localNextFree: state.localDone % 2 === 1 && !localHeld,
      audioChaptersUnlocked: Object.keys(state.audiobooks).length, audioChaptersFreeLeft: Math.max(0, MONETIZATION.audioChaptersFree - Object.keys(state.audiobooks).length), audioCredits: state.audio,
      audioChaptersFree: MONETIZATION.audioChaptersFree, audioChaptersPerVideo: MONETIZATION.audioChaptersPerVideo };
  }
}
