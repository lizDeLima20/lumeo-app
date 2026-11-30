import { IndexedDbService, STORE_NAMES, type StoreName } from "../services/IndexedDbService";
import type { LibraryStore, RemoteItem, SyncKind, SyncRecord } from "./LibrarySyncEngine";

type Row = Record<string, unknown>;

/** Fields of a book that only mean something on the device that has its file. Never synced. */
export const DEVICE_ONLY_BOOK_FIELDS = ["availability", "offlineAvailability", "conversionStatus", "documentMode", "textCapability", "limaCapability", "sourceVersion"] as const;

/** A cover image embedded in the record (data:/blob:) stays on the device; only short web addresses travel. */
export function syncableCover(cover: unknown): string {
  return typeof cover === "string" && /^https:\/\//.test(cover) && cover.length <= 2048 ? cover : "";
}

/** Plain stores whose rows travel as they are (keyed by `key`). */
const PLAIN: ReadonlyArray<{ kind: SyncKind; store: StoreName; key: string }> = [
  { kind: "shelf", store: STORE_NAMES.genres, key: "id" },
  { kind: "progress", store: STORE_NAMES.progress, key: "bookId" },
  { kind: "bookmark", store: STORE_NAMES.bookmarks, key: "id" },
  { kind: "highlight", store: STORE_NAMES.highlights, key: "id" },
  { kind: "annotation", store: STORE_NAMES.annotations, key: "id" },
  { kind: "review", store: STORE_NAMES.readingReviews, key: "id" },
];
const PREFERENCE_STORES = [STORE_NAMES.readerPreferences, STORE_NAMES.imageReaderPreferences] as const;

/**
 * The library of one account as sync records, read from and written to its own IndexedDB (the same
 * stores the repositories use). Books from another device arrive as cards without a file
 * ("MISSING_FILE", "REMOTE_ONLY"): the library and the readers already handle that state, and the
 * book can be fetched again from its source (Drive, catalogue, Community).
 */
export class IndexedDbLibraryStore implements LibraryStore {
  /** `owner`: the account's library id, the bucket of its Google Drive sources. */
  public constructor(private readonly database: IndexedDbService, private readonly owner: string) {}

  private all(store: StoreName): Promise<Row[]> { return this.database.getAll<Row>(store); }
  private get(store: StoreName, id: string): Promise<Row | undefined> { return this.database.request<Row | undefined>(store, "readonly", value => value.get(id)); }
  private put(store: StoreName, row: Row): Promise<unknown> { return this.database.request(store, "readwrite", value => value.put(row)); }
  private remove(store: StoreName, id: string): Promise<unknown> { return this.database.request(store, "readwrite", value => value.delete(id)); }

  private sourcesKey(): string { return `googleLibraries:${this.owner}`; }

  public static bookPayload(row: Row): Row {
    const out: Row = { ...row, cover: syncableCover(row.cover) };
    for (const field of DEVICE_ONLY_BOOK_FIELDS) delete out[field];
    return out;
  }

  public async snapshot(): Promise<SyncRecord[]> {
    const records: SyncRecord[] = [];
    for (const row of await this.all(STORE_NAMES.books)) if (typeof row.id === "string") records.push({ kind: "book", id: row.id, payload: IndexedDbLibraryStore.bookPayload(row) });
    for (const spec of PLAIN) for (const row of await this.all(spec.store)) {
      const id = row[spec.key];
      if (typeof id === "string" && id) records.push({ kind: spec.kind, id, payload: row });
    }
    for (const store of PREFERENCE_STORES) for (const row of await this.all(store)) {
      if (typeof row.key === "string") records.push({ kind: "preference", id: `${store}:${row.key}`, payload: row });
    }
    for (const source of await this.sources()) {
      if (typeof source.id === "string") { const { userId: _owner, ...payload } = source; records.push({ kind: "driveSource", id: source.id, payload }); }
    }
    return records;
  }

  private async sources(): Promise<Row[]> {
    const row = await this.get(STORE_NAMES.librarySettings, this.sourcesKey());
    return Array.isArray(row?.value) ? row.value as Row[] : [];
  }

  public async apply(item: RemoteItem): Promise<SyncRecord | null> {
    switch (item.kind) {
      case "book": return this.applyBook(item);
      case "driveSource": return this.applySource(item);
      case "preference": {
        const [store, ...rest] = item.id.split(":"), name = rest.join(":");
        const target = PREFERENCE_STORES.find(value => value === store);
        if (!target || !name) return null;
        if (item.deleted || !item.payload) { await this.remove(target, name); return null; }
        const row = { ...item.payload, key: name }; await this.put(target, row);
        return { kind: "preference", id: item.id, payload: row };
      }
      default: {
        const spec = PLAIN.find(value => value.kind === item.kind);
        if (!spec) return null;
        if (item.deleted || !item.payload) { await this.remove(spec.store, item.id); return null; }
        const row = { ...item.payload, [spec.key]: item.id }; await this.put(spec.store, row);
        return { kind: item.kind, id: item.id, payload: row };
      }
    }
  }

  private async applyBook(item: RemoteItem): Promise<SyncRecord | null> {
    const local = await this.get(STORE_NAMES.books, item.id);
    const hasFile = Boolean(await this.get(STORE_NAMES.files, item.id));
    if (item.deleted || !item.payload) {
      // Removed on another device. A book whose file is on this device stays here: never lose a
      // file through sync. It is kept as known, so it is not sent back.
      if (local && hasFile) return { kind: "book", id: item.id, payload: IndexedDbLibraryStore.bookPayload(local) };
      if (local) await this.remove(STORE_NAMES.books, item.id);
      return null;
    }
    const deviceOnly: Row = {};
    for (const field of DEVICE_ONLY_BOOK_FIELDS) if (local && local[field] !== undefined) deviceOnly[field] = local[field];
    const incoming = IndexedDbLibraryStore.bookPayload({ ...item.payload, id: item.id });
    const row: Row = local
      ? { ...incoming, ...deviceOnly, cover: incoming.cover || local.cover }
      : { ...incoming, availability: hasFile ? "AVAILABLE" : "MISSING_FILE", offlineAvailability: hasFile ? "AVAILABLE" : "REMOTE_ONLY", conversionStatus: "notConverted" };
    await this.put(STORE_NAMES.books, row);
    return { kind: "book", id: item.id, payload: IndexedDbLibraryStore.bookPayload(row) };
  }

  private async applySource(item: RemoteItem): Promise<SyncRecord | null> {
    const sources = await this.sources(), others = sources.filter(source => source.id !== item.id);
    if (item.deleted || !item.payload) {
      if (others.length !== sources.length) await this.put(STORE_NAMES.librarySettings, { key: this.sourcesKey(), value: others });
      return null;
    }
    // The link belongs to this account's bucket here, whatever it was called on the other device.
    const source = { ...item.payload, id: item.id, userId: this.owner };
    await this.put(STORE_NAMES.librarySettings, { key: this.sourcesKey(), value: [...others, source] });
    const { userId: _owner, ...payload } = source;
    return { kind: "driveSource", id: item.id, payload };
  }
}
