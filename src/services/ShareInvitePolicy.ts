/**
 * When the "recommend Lumeo" invitation may appear after a finished book or comic, so that it stays
 * rare and never insists:
 *  - at most once every 30 days, whatever the answer (or none);
 *  - not for 180 days after the reader shared Lumeo (from the invitation or from the menu);
 *  - never again after three "Not now".
 * Only this device's own counters are kept (no account, no server, no tracking).
 */
export interface ShareInviteState { lastShownAt?: number; sharedAt?: number; dismissals?: number; }
export interface ShareInviteStore { get(): string | null; set(value: string): void; }

const DAY = 24 * 60 * 60 * 1000;

export class ShareInvitePolicy {
  public static readonly key = "lumeo.shareInvite.v1";
  public static readonly cooldownMs = 30 * DAY;
  public static readonly afterShareMs = 180 * DAY;
  public static readonly maxDismissals = 3;

  public constructor(private readonly store: ShareInviteStore = ShareInvitePolicy.localStore(), private readonly now: () => number = Date.now) {}

  public canShow(): boolean {
    const state = this.read(); if (!state) return false;
    const now = this.now();
    if ((state.dismissals ?? 0) >= ShareInvitePolicy.maxDismissals) return false;
    if (state.lastShownAt !== undefined && now - state.lastShownAt < ShareInvitePolicy.cooldownMs) return false;
    if (state.sharedAt !== undefined && now - state.sharedAt < ShareInvitePolicy.afterShareMs) return false;
    return true;
  }

  public shown(): void { this.write(state => ({ ...state, lastShownAt: this.now() })); }
  public shared(): void { this.write(state => ({ ...state, sharedAt: this.now() })); }
  public dismissed(): void { this.write(state => ({ ...state, dismissals: (state.dismissals ?? 0) + 1 })); }

  /** null when the device's storage cannot be read: then the invitation is not shown at all. */
  private read(): ShareInviteState | null {
    try {
      const raw = this.store.get(); if (!raw) return this.memory ?? {};
      const value = JSON.parse(raw) as unknown;
      return value && typeof value === "object" ? value as ShareInviteState : {};
    } catch { return null; }
  }
  private write(change: (state: ShareInviteState) => ShareInviteState): void {
    // Kept in memory too, so a device that cannot store anything still sees it once per session at most.
    this.memory = change(this.read() ?? this.memory ?? {});
    try { this.store.set(JSON.stringify(this.memory)); } catch { /* memory only */ }
  }
  private memory: ShareInviteState | null = null;

  private static localStore(): ShareInviteStore {
    return {
      get: () => globalThis.localStorage?.getItem(ShareInvitePolicy.key) ?? null,
      set: value => globalThis.localStorage?.setItem(ShareInvitePolicy.key, value),
    };
  }
}
