/**
 * What the Drive requests met on this device, for "Copiar diagnóstico": testers on different
 * Wi-Fi networks and carriers send it, so the cause of a failure is read instead of guessed.
 * It holds no file or folder id, name, link, key or token: only the kind of request, how it
 * ended and the network it ran on.
 */
export type DriveRequestKind = "metadata" | "list" | "content" | "other";
export type DriveRequestOutcome = "ok" | "http" | "network" | "timeout" | "cancelled";
export interface DriveNetworkEvent {
  at: string; request: DriveRequestKind; transport: "public" | "private"; outcome: DriveRequestOutcome;
  status: number | null; reason: string | null; ms: number; online: boolean | null; connection: string | null;
}
export interface DriveNetworkChange { at: string; event: string; connection: string | null; }
export interface DriveNetworkReport {
  counts: Record<DriveRequestOutcome, number>; failures: DriveNetworkEvent[]; recent: DriveNetworkEvent[]; changes: DriveNetworkChange[];
}

const KEY = "lumeo.diagnostics.driveNetwork";
const MAX_FAILURES = 40, MAX_RECENT = 10, MAX_CHANGES = 20;

/** Drive API paths name the request without the id: "files/<id>?alt=media" is content. */
export function driveRequestKind(path: string): DriveRequestKind {
  if (/[?&]alt=media(?:&|$)/.test(path)) return "content";
  if (/^files\?/.test(path)) return "list";
  if (/^files\/[^/?]+\?/.test(path)) return "metadata";
  return "other";
}

/** A reason Drive gave (rateLimitExceeded, automatedQueries…): a word, never a message. */
function safeReason(value: string | undefined): string | null { return value && /^[A-Za-z_]{1,40}$/.test(value) ? value : null; }

function connection(): string | null {
  const value = (globalThis.navigator as { connection?: { type?: unknown; effectiveType?: unknown } } | undefined)?.connection;
  const type = typeof value?.type === "string" ? value.type : null, effective = typeof value?.effectiveType === "string" ? value.effectiveType : null;
  return type || effective ? [type, effective].filter(Boolean).join("/") : null;
}

export class DriveNetworkLog {
  private static loaded: DriveNetworkReport | null = null;
  private static listening = false;

  public static record(event: { request: DriveRequestKind; transport: "public" | "private"; outcome: DriveRequestOutcome; status?: number; reason?: string; ms: number }): void {
    this.listen();
    const report = this.report();
    const entry: DriveNetworkEvent = { at: new Date().toISOString(), request: event.request, transport: event.transport, outcome: event.outcome,
      status: event.status ?? null, reason: safeReason(event.reason), ms: Math.max(0, Math.round(event.ms)),
      online: typeof navigator === "undefined" ? null : navigator.onLine, connection: connection() };
    report.counts[entry.outcome]++;
    if (entry.outcome === "ok") report.recent = [...report.recent, entry].slice(-MAX_RECENT);
    else report.failures = [...report.failures, entry].slice(-MAX_FAILURES);
    this.save(report);
  }

  /** Online/offline and connection-type changes: a request that fails right after one is a network switch. */
  public static listen(): void {
    if (this.listening || typeof window === "undefined") return;
    this.listening = true;
    const note = (event: string): void => { const report = this.report(); report.changes = [...report.changes, { at: new Date().toISOString(), event, connection: connection() }].slice(-MAX_CHANGES); this.save(report); };
    window.addEventListener("online", () => note("online"));
    window.addEventListener("offline", () => note("offline"));
    (navigator as { connection?: EventTarget }).connection?.addEventListener?.("change", () => note("change"));
  }

  public static report(): DriveNetworkReport {
    if (this.loaded) return this.loaded;
    let stored: Partial<DriveNetworkReport> | null = null;
    try { stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<DriveNetworkReport> | null; } catch { stored = null; }
    const counts = { ok: 0, http: 0, network: 0, timeout: 0, cancelled: 0, ...(stored?.counts ?? {}) };
    this.loaded = { counts, failures: Array.isArray(stored?.failures) ? stored!.failures : [], recent: Array.isArray(stored?.recent) ? stored!.recent : [], changes: Array.isArray(stored?.changes) ? stored!.changes : [] };
    return this.loaded;
  }

  public static clear(): void { this.loaded = null; try { localStorage.removeItem(KEY); } catch { /* nothing kept */ } }

  private static save(report: DriveNetworkReport): void {
    this.loaded = report;
    // Kept across restarts: a tester copies the diagnostic after the failure, often later.
    try { localStorage.setItem(KEY, JSON.stringify(report)); } catch { /* memory only */ }
  }
}
