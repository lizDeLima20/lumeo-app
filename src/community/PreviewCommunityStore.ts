import type { CommunityApi } from "./CommunityApi";
import { PreviewCommunityApi } from "./PreviewCommunityApi";

/**
 * The demonstration Community of a test preview, kept in this browser between visits (localStorage),
 * so authors, works, the review and comments survive a reload while the Lumeo Web is tried out.
 * Never Lumeo's server; nothing leaves the browser except the files the author sends to their own
 * Google Drive. Saved after every call, whatever it was.
 */
export function persistedPreviewCommunity(storage: Pick<Storage, "getItem" | "setItem"> | null, key: string): CommunityApi {
  const api = new PreviewCommunityApi();
  try { const raw = storage?.getItem(key); if (raw) api.restore(raw); } catch { /* storage blocked: memory only */ }
  const keep = (): void => { try { storage?.setItem(key, api.snapshot()); } catch { /* full or blocked: memory only */ } };
  return new Proxy(api, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof value !== "function" || property === "snapshot" || property === "restore") return value;
      return (...args: unknown[]) => {
        const result = (value as (...items: unknown[]) => unknown).apply(target, args);
        void Promise.resolve(result).then(keep, keep);
        return result;
      };
    },
  });
}
