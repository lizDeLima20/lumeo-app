import { studioId } from "../domain/StudioProject";

/** An image of a project as stored: the bytes and what the renderers need to place them. */
export interface StudioImage {
  readonly id: string;
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

/** Where the Studio keeps imported images (panels, pages, covers, the author's photo). */
export interface StudioImageRepository {
  put(blob: Blob, width: number, height: number): Promise<string>;
  get(id: string): Promise<StudioImage | null>;
  /** An image back under its own id (a project synced from another device). */
  restore(image: StudioImage): Promise<void>;
  delete(ids: readonly string[]): Promise<void>;
}

/** The IndexedDB database of an account's Studio images. Account deletion erases it by this name. */
export function studioImageDatabaseName(owner: string): string { return `lumeo-studio-${owner}`; }

/**
 * The images in IndexedDB, one database per account (lumeo-studio-<account>): localStorage is too
 * small for art, and the library's own database is never touched. cleanAccountBrowserData deletes
 * this database together with the rest of the account.
 */
export class IndexedDbStudioImageStore implements StudioImageRepository {
  private static readonly STORE = "images";
  private opening: Promise<IDBDatabase> | null = null;

  public constructor(private readonly name: string, private readonly factory: IDBFactory = indexedDB) {}

  public async put(blob: Blob, width: number, height: number): Promise<string> {
    const id = studioId();
    await this.run("readwrite", store => store.put({ id, blob, width, height }));
    return id;
  }

  public async restore(image: StudioImage): Promise<void> {
    await this.run("readwrite", store => store.put({ id: image.id, blob: image.blob, width: image.width, height: image.height }));
  }

  public async get(id: string): Promise<StudioImage | null> {
    const value = await this.run<unknown>("readonly", store => store.get(id));
    const image = value as StudioImage | undefined;
    return image && image.blob instanceof Blob ? image : null;
  }

  public async delete(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.run("readwrite", store => { let last: IDBRequest = store.delete(ids[0] as string); for (const id of ids.slice(1)) last = store.delete(id); return last; });
  }

  private database(): Promise<IDBDatabase> {
    this.opening ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(IndexedDbStudioImageStore.STORE)) request.result.createObjectStore(IndexedDbStudioImageStore.STORE, { keyPath: "id" }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { this.opening = null; reject(request.error ?? new Error("STUDIO_IMAGES_UNAVAILABLE")); };
    });
    return this.opening;
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<T> {
    const database = await this.database();
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(IndexedDbStudioImageStore.STORE, mode);
      const request = work(transaction.objectStore(IndexedDbStudioImageStore.STORE));
      transaction.oncomplete = () => resolve(request.result as T);
      transaction.onerror = () => reject(transaction.error ?? new Error("STUDIO_IMAGES_FAILED"));
      transaction.onabort = () => reject(transaction.error ?? new Error("STUDIO_IMAGES_FAILED"));
    });
  }
}

/** In memory: the layout checks and the tests, never the app. */
export class MemoryStudioImageStore implements StudioImageRepository {
  public readonly images = new Map<string, StudioImage>();
  public async put(blob: Blob, width: number, height: number): Promise<string> { const id = studioId(); this.images.set(id, { id, blob, width, height }); return id; }
  public async get(id: string): Promise<StudioImage | null> { return this.images.get(id) ?? null; }
  public async restore(image: StudioImage): Promise<void> { this.images.set(image.id, image); }
  public async delete(ids: readonly string[]): Promise<void> { ids.forEach(id => this.images.delete(id)); }
}
