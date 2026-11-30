import { registerPlugin, type Plugin } from "@capacitor/core";

interface LegacyLibraryPlugin extends Plugin { claim(options: { browserData: boolean }): Promise<{ owner: boolean }>; }
const NativeLegacyLibrary = registerPlugin<LegacyLibraryPlugin>("LegacyLibrary");

/** Where versions before per-account storage kept everything; nothing here is ever moved or copied. */
export const LEGACY_NAMESPACE = "personal";
const LEGACY_DATABASES = ["lumeo-library-personal", "lumeo-library"];
const LEGACY_FOLDERS = ["lumeo-books", "lumeo-audiobooks"];

/** Anything an older version left in this WebView. When the WebView can't tell, it counts: claiming an empty library is harmless. */
export async function hasLegacyBrowserData(): Promise<boolean> {
  try {
    const existing = new Set((await indexedDB.databases()).map(item => item.name));
    for (const name of LEGACY_DATABASES) if (existing.has(name) && await hasRecords(name)) return true;
    if (navigator.storage && "getDirectory" in navigator.storage) {
      const root = await navigator.storage.getDirectory();
      for (const folder of LEGACY_FOLDERS) if (await hasEntries(root, folder)) return true;
    }
    return false;
  } catch { return true; }
}

async function hasRecords(name: string): Promise<boolean> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  try {
    const stores = [...database.objectStoreNames];
    if (!stores.length) return false;
    const transaction = database.transaction(stores, "readonly");
    const counts = await Promise.all(stores.map(store => new Promise<number>((resolve, reject) => {
      const request = transaction.objectStore(store).count();
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    })));
    return counts.some(count => count > 0);
  } finally { database.close(); }
}

async function hasEntries(root: FileSystemDirectoryHandle, folder: string): Promise<boolean> {
  try {
    const parent = await root.getDirectoryHandle(folder), own = await parent.getDirectoryHandle(LEGACY_NAMESPACE);
    for await (const _ of (own as unknown as AsyncIterable<unknown>)) return true;
    return false;
  } catch (error) { if (error instanceof DOMException && error.name === "NotFoundError") return false; throw error; }
}

/**
 * The library this account opens. The first real account to open the app after the update owns what
 * was already on the device, in place, so an update never shows an empty library; every other account
 * keeps its own. The native side keeps the answer, once, for the account it knows is signed in.
 */
export async function libraryNamespace(namespace: string): Promise<string> {
  try {
    const { owner } = await NativeLegacyLibrary.claim({ browserData: await hasLegacyBrowserData() });
    return owner ? LEGACY_NAMESPACE : namespace;
  } catch (error) {
    console.warn(JSON.stringify({ event: "LEGACY_LIBRARY_CLAIM_FAILED", reason: error instanceof Error ? error.message : "unknown" }));
    return namespace;
  }
}
