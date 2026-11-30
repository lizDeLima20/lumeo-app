/**
 * The account's library in sync across devices (Android, Lumeo Web): metadata only, through
 * Lumeo's server (supabase/functions/library). Files never leave the device.
 *
 * How it works, with no hook in the readers or the library screens:
 * 1. a snapshot of what is stored locally (LibraryStore) is compared, item by item, with the hash
 *    each item had at the last sync: what changed (or disappeared) is sent;
 * 2. the server keeps, per item, the latest change (a deletion wins a tie);
 * 3. everything after the last cursor comes back and is written locally - the server's answer is
 *    the final word, so two devices end up the same.
 */
export type SyncKind = "book" | "shelf" | "progress" | "bookmark" | "highlight" | "annotation" | "review" | "driveSource" | "preference";

export interface SyncRecord { readonly kind: SyncKind; readonly id: string; readonly payload: Record<string, unknown> }
export interface RemoteItem { readonly kind: SyncKind; readonly id: string; readonly payload: Record<string, unknown> | null; readonly deleted: boolean; readonly updatedAt: number }

/** What is stored on this device, as sync records, and how a record from elsewhere is written. */
export interface LibraryStore {
  snapshot(): Promise<SyncRecord[]>;
  /** Writes a record from another device; returns the record as it now reads locally (its hash is kept). */
  apply(item: RemoteItem): Promise<SyncRecord | null>;
}

export interface SyncTransport { call<T>(route: "/library/pull" | "/library/push" | "/library/claim-legacy", body: Record<string, unknown>): Promise<T> }

export interface SyncState { cursor: number; known: Record<string, string>; legacyClaimed: boolean }
export interface SyncStateStore { load(): Promise<SyncState | null>; save(state: SyncState): Promise<void> }

export interface SyncReport { pushed: number; pulled: number; applied: number }

/** Errors that mean "the server is not there yet" (function not deployed, offline): sync quietly waits. */
export function syncUnavailable(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code ?? "");
  return code === "UNAVAILABLE" || code === "NOT_FOUND" || code === "UNAUTHENTICATED" || code === "UNIMPLEMENTED";
}

const key = (kind: SyncKind, id: string): string => `${kind}\u0000${id}`;

/** A stable text for any JSON value: object keys sorted, so equal items always give equal hashes. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value as Record<string, unknown>).filter(name => (value as Record<string, unknown>)[name] !== undefined).sort()
    .map(name => `${JSON.stringify(name)}:${canonical((value as Record<string, unknown>)[name])}`).join(",")}}`;
}

/** cyrb53: a fast 53-bit string hash, enough to notice that an item changed (not a security hash). */
export function hash(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) { const code = text.charCodeAt(index); h1 = Math.imul(h1 ^ code, 2654435761); h2 = Math.imul(h2 ^ code, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export class LibrarySyncEngine {
  public static readonly BATCH_ITEMS = 200;
  public static readonly BATCH_BYTES = 1_500_000;
  private running: Promise<SyncReport> | null = null;

  public constructor(private readonly store: LibraryStore, private readonly transport: SyncTransport, private readonly state: SyncStateStore,
    private readonly now: () => number = Date.now) {}

  /** One sync at a time; a second call while one runs waits for that one. */
  public sync(): Promise<SyncReport> {
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  private async run(): Promise<SyncReport> {
    const state: SyncState = (await this.state.load()) ?? { cursor: 0, known: {}, legacyClaimed: false };
    // The old site's library comes in once, through the same pull below.
    if (!state.legacyClaimed) {
      try { await this.transport.call("/library/claim-legacy", {}); state.legacyClaimed = true; }
      catch (error) { if (syncUnavailable(error)) throw error; }
    }
    // 1. What changed here since the last sync.
    const local = await this.store.snapshot(), seen = new Set<string>(), changes: RemoteItem[] = [], at = this.now();
    for (const record of local) {
      const name = key(record.kind, record.id), digest = hash(canonical(record.payload));
      seen.add(name);
      if (state.known[name] !== digest) changes.push({ kind: record.kind, id: record.id, payload: record.payload, deleted: false, updatedAt: at });
    }
    for (const name of Object.keys(state.known)) {
      if (seen.has(name)) continue;
      const [kind, id] = name.split("\u0000") as [SyncKind, string];
      changes.push({ kind, id, payload: null, deleted: true, updatedAt: at });
    }
    // 2. Sent in batches the server accepts.
    for (const batch of LibrarySyncEngine.batches(changes)) await this.transport.call("/library/push", { items: batch });
    // 3. The server's final word, written here.
    let pulled = 0, applied = 0, more = true;
    while (more) {
      const page = await this.transport.call<{ items: RemoteItem[]; cursor: number; more: boolean }>("/library/pull", { since: state.cursor });
      for (const item of page.items) {
        pulled++;
        const name = key(item.kind, item.id);
        const written = await this.store.apply(item);
        if (written) { state.known[name] = hash(canonical(written.payload)); applied++; }
        else delete state.known[name];
      }
      state.cursor = page.cursor;
      more = page.more && page.items.length > 0;
      await this.state.save(state);
    }
    await this.state.save(state);
    return { pushed: changes.length, pulled, applied };
  }

  public static batches(items: readonly RemoteItem[]): RemoteItem[][] {
    const out: RemoteItem[][] = []; let current: RemoteItem[] = [], bytes = 0;
    for (const item of items) {
      const size = JSON.stringify(item).length;
      if (current.length && (current.length >= LibrarySyncEngine.BATCH_ITEMS || bytes + size > LibrarySyncEngine.BATCH_BYTES)) { out.push(current); current = []; bytes = 0; }
      current.push(item); bytes += size;
    }
    if (current.length) out.push(current);
    return out;
  }
}
