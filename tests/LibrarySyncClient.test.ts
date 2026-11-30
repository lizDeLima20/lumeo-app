import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { IndexedDbService, STORE_NAMES } from "../src/services/IndexedDbService";
import { IndexedDbLibraryStore, syncableCover } from "../src/sync/IndexedDbLibraryStore";
import { LibrarySyncEngine, canonical, hash, type LibraryStore, type RemoteItem, type SyncRecord, type SyncState, type SyncTransport } from "../src/sync/LibrarySyncEngine";
import { WebPremiumBilling } from "../src/monetization/WebPremiumBilling";
import { LumeoServerHttp } from "../src/platform/LumeoServerHttp";

/* Step 2 in the app: the library (metadata only) in sync between devices, with no hook in the readers. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** A server with the real rules (latest change wins, a deletion wins a tie, a counter per change). */
class FakeServer {
  private seq = 0;
  public readonly items = new Map<string, RemoteItem & { seq: number }>();
  public transport(): SyncTransport {
    return { call: async <T>(route: string, body: Record<string, unknown>): Promise<T> => {
      if (route === "/library/claim-legacy") return { claimed: 0 } as T;
      if (route === "/library/push") {
        for (const item of body.items as RemoteItem[]) {
          const name = `${item.kind}:${item.id}`, current = this.items.get(name);
          if (!current || item.updatedAt > current.updatedAt || (item.updatedAt === current.updatedAt && item.deleted && !current.deleted)) this.items.set(name, { ...item, seq: ++this.seq });
        }
        return {} as T;
      }
      const since = Number(body.since), page = [...this.items.values()].filter(item => item.seq > since).sort((a, b) => a.seq - b.seq).slice(0, 2);
      return { items: page, cursor: page.length ? page[page.length - 1]!.seq : since, more: page.length === 2 } as T;
    } };
  }
}

/** A device's library in memory, as LibraryStore sees it. */
class MemoryLibrary implements LibraryStore {
  public readonly rows = new Map<string, SyncRecord>();
  public files = new Set<string>();
  public async snapshot() { return [...this.rows.values()]; }
  public async apply(item: RemoteItem) {
    const name = `${item.kind}:${item.id}`;
    if (item.deleted || !item.payload) { if (item.kind === "book" && this.files.has(item.id)) return this.rows.get(name) ?? null; this.rows.delete(name); return null; }
    const record = { kind: item.kind, id: item.id, payload: item.payload }; this.rows.set(name, record); return record;
  }
}
const memoryState = () => { let value: SyncState | null = null; return { load: async () => value, save: async (state: SyncState) => { value = JSON.parse(JSON.stringify(state)); } }; };

describe("Sincronização: dois aparelhos convergem", () => {
  it("o que um faz o outro recebe; a última edição vence; nada volta em loop", async () => {
    let clock = 1000;
    const server = new FakeServer(), phone = new MemoryLibrary(), web = new MemoryLibrary();
    const phoneSync = new LibrarySyncEngine(phone, server.transport(), memoryState(), () => clock);
    const webSync = new LibrarySyncEngine(web, server.transport(), memoryState(), () => clock);
    phone.rows.set("book:b1", { kind: "book", id: "b1", payload: { id: "b1", title: "Dom Casmurro" } });
    phone.rows.set("progress:b1", { kind: "progress", id: "b1", payload: { bookId: "b1", progressPercent: 10 } });
    assert.equal((await phoneSync.sync()).pushed, 2);
    await webSync.sync();
    assert.deepEqual(web.rows.get("progress:b1")?.payload, { bookId: "b1", progressPercent: 10 });
    clock = 2000; web.rows.set("progress:b1", { kind: "progress", id: "b1", payload: { bookId: "b1", progressPercent: 55 } });
    await webSync.sync(); await phoneSync.sync();
    assert.deepEqual(phone.rows.get("progress:b1")?.payload, { bookId: "b1", progressPercent: 55 });
    assert.equal((await phoneSync.sync()).pushed, 0, "sem mudança, nada é enviado de novo");
    assert.equal((await webSync.sync()).pushed, 0);
  });

  it("apagar num aparelho apaga no outro, mas nunca um livro cujo arquivo está no aparelho", async () => {
    let clock = 1000;
    const server = new FakeServer(), a = new MemoryLibrary(), b = new MemoryLibrary();
    const syncA = new LibrarySyncEngine(a, server.transport(), memoryState(), () => clock), syncB = new LibrarySyncEngine(b, server.transport(), memoryState(), () => clock);
    a.rows.set("book:b1", { kind: "book", id: "b1", payload: { title: "Com arquivo em B" } });
    a.rows.set("bookmark:m1", { kind: "bookmark", id: "m1", payload: { id: "m1" } });
    await syncA.sync(); await syncB.sync();
    b.files.add("b1");
    clock = 2000; a.rows.clear(); await syncA.sync(); await syncB.sync();
    assert.equal(b.rows.has("bookmark:m1"), false);
    assert.equal(b.rows.has("book:b1"), true, "o livro com arquivo fica");
    assert.equal((await syncB.sync()).pushed, 0, "e não é reenviado (sem vai e volta)");
  });

  it("lotes de no máximo 200 itens; hash estável independente da ordem das chaves", () => {
    const items = Array.from({ length: 450 }, (_, index) => ({ kind: "book" as const, id: `b${index}`, payload: {}, deleted: false, updatedAt: 1 }));
    assert.deepEqual(LibrarySyncEngine.batches(items).map(batch => batch.length), [200, 200, 50]);
    assert.equal(hash(canonical({ a: 1, b: { c: 2, d: 3 } })), hash(canonical({ b: { d: 3, c: 2 }, a: 1 })));
  });
});

describe("Sincronização: a biblioteca no IndexedDB", () => {
  it("livro de outro aparelho entra sem arquivo; campos do aparelho e capas embutidas não viajam", async () => {
    const database = new IndexedDbService(`lumeo-library-sync-${Math.random()}`), store = new IndexedDbLibraryStore(database, "account-x");
    await database.request(STORE_NAMES.books, "readwrite", value => value.put({ id: "local", title: "Local", cover: "data:image/png;base64,AAAA", availability: "AVAILABLE", offlineAvailability: "AVAILABLE", genreId: "g" }));
    const [mine] = (await store.snapshot()).filter(record => record.kind === "book");
    assert.equal(mine?.payload.cover, "");
    assert.equal(mine?.payload.availability, undefined);
    const written = await store.apply({ kind: "book", id: "remote", payload: { id: "remote", title: "Do celular", cover: "https://drive.google.com/thumbnail?id=x", availability: "AVAILABLE" }, deleted: false, updatedAt: 5 });
    const row = await database.request<Record<string, unknown>>(STORE_NAMES.books, "readonly", value => value.get("remote"));
    assert.equal(row?.availability, "MISSING_FILE");
    assert.equal(row?.offlineAvailability, "REMOTE_ONLY");
    assert.equal(written?.payload.availability, undefined);
    assert.equal(syncableCover("blob:http://x/1"), "");
  });

  it("fontes do Google Drive passam para o 'balde' da conta neste aparelho", async () => {
    const database = new IndexedDbService(`lumeo-library-sync-${Math.random()}`), store = new IndexedDbLibraryStore(database, "account-here");
    await store.apply({ kind: "driveSource", id: "s1", payload: { id: "s1", folderId: "F", name: "HQs", userId: "account-elsewhere" }, deleted: false, updatedAt: 1 });
    const row = await database.request<{ value: Array<Record<string, unknown>> }>(STORE_NAMES.librarySettings, "readonly", value => value.get("googleLibraries:account-here"));
    assert.deepEqual(row?.value.map(source => source.userId), ["account-here"]);
    const [record] = (await store.snapshot()).filter(value => value.kind === "driveSource");
    assert.equal(record?.payload.userId, undefined);
  });
});

describe("Premium no site", () => {
  it("só consulta o servidor; não vende nada; guarda a última resposta por conta", async () => {
    const memory = new Map<string, string>();
    const server = new LumeoServerHttp(async () => "t", "https://x", (async () => new Response(JSON.stringify({ premium: true, source: "hotmart", expiresAt: null }))) as unknown as typeof fetch);
    const billing = new WebPremiumBilling(server, async () => "uid-1", { getItem: key => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value); } });
    assert.equal((await billing.entitlement()).source, "hotmart");
    assert.deepEqual((await billing.cachedEntitlement()).premium, true);
    assert.deepEqual(await billing.products(), { products: [] });
    assert.deepEqual(await billing.health(), { purchasesEnabled: false, reason: "WEB" });
    await assert.rejects(billing.purchase(), /PURCHASE_NOT_ON_WEB/);
  });

  it("no App: Premium web só com o login unificado; sincronização silenciosa sem servidor; Android sem mudança de regra", () => {
    const app = read("src/core/App.ts");
    assert.match(app, /new PremiumManager\(FirebaseAccount\.web\s*\? new WebPremiumBilling/);
    assert.match(app, /if \(syncUnavailable\(error\)\) stopped = true;/);
    assert.match(app, /this\.router\.currentRoute !== "reader"/);
    assert.doesNotMatch(read("src/monetization/MonetizationConfig.ts"), /web|sync/i);
  });
});
