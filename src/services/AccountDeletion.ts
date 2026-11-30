import { registerPlugin } from "@capacitor/core";
import { IndexedDbService } from "./IndexedDbService";

export interface DeletionReceipt { status: "none" | "requested" | "approved" | "processing" | "needs_review" | "completed"; requestId?: string; decisionsRequired?: boolean; contact?: string }
export interface AccountDeletionPlugin {
  requestDeletion(): Promise<DeletionReceipt>;
  deletionStatus(): Promise<DeletionReceipt>;
  cleanupAccountData(options: { namespace: string }): Promise<{ namespace: string; requestId: string; legacyPreserved: boolean }>;
}
export const AccountDeletionNative = registerPlugin<AccountDeletionPlugin>("FirebaseAccount");
export async function accountNamespace(uid: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`lumeo:${uid}`));
  return `account-${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("")}`;
}
/**
 * What a failed request tells the person. Only an interrupted answer can mean the server got it;
 * anything the server or Google clearly refused registered nothing. Asking again is always safe:
 * the server keeps one request per account.
 */
export function deletionFailure(error: unknown): "unavailable" | "confirmFailed" | "otherAccount" | "failed" {
  const code = error instanceof Error ? error.message : "";
  if (code === "NOT_FOUND" || code === "UNIMPLEMENTED") return "unavailable";
  if (code === "SAME_ACCOUNT_REQUIRED") return "otherAccount";
  if (["GOOGLE_CONFIRMATION_CANCELLED", "GOOGLE_CONFIRMATION_FAILED", "RECENT_LOGIN_REQUIRED", "NO_WEB_CLIENT", "SIGN_IN_REQUIRED", "FAILED_PRECONDITION", "UNAUTHENTICATED", "PERMISSION_DENIED"].includes(code)) return "confirmFailed";
  return "failed";
}
export function validAccountNamespace(namespace: string): boolean { return /^account-[a-f0-9]{64}$/.test(namespace); }

/** Exact owned paths only. Never clears an origin, "personal", other UIDs or external files. */
export async function cleanAccountBrowserData(namespace: string, database = new IndexedDbService(`lumeo-library-${namespace}`)): Promise<void> {
  if (!validAccountNamespace(namespace)) throw new Error("INVALID_ACCOUNT_NAMESPACE");
  await database.destroy();
  if (navigator.storage && "getDirectory" in navigator.storage) {
    const root = await navigator.storage.getDirectory();
    for (const name of ["lumeo-books", "lumeo-audiobooks"]) {
      try { const parent = await root.getDirectoryHandle(name); await parent.removeEntry(namespace, { recursive: true }); }
      catch (error) { if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error; }
    }
  }
  // The Studio's images (src/studio/media/StudioImageStore.ts): their own database, per account.
  await deleteDatabase(`lumeo-studio-${namespace}`);
  const prefix = `lumeo:${namespace}:`;
  for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
  if (typeof caches !== "undefined") for (const key of await caches.keys()) if (key.startsWith(`lumeo-${namespace}-`)) await caches.delete(key);
}

export const PENDING_DELETION_KEY = "lumeo:pending-account-deletion:";

/** Deletes an IndexedDB database by name; one that never existed is already gone. */
function deleteDatabase(name: string): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("STUDIO_IMAGES_NOT_DELETED"));
    // Another tab still has it open: it is deleted as soon as that tab lets go.
    request.onblocked = () => resolve();
  });
}
