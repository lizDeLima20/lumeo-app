import { NativeNetworkDiagnostics } from "../services/NativeNetworkDiagnostics";

/**
 * What the first bytes of a downloaded book really are, before anything reaches the library: a PDF
 * starts with "%PDF-", an EPUB or CBZ is a ZIP ("PK\x03\x04"), a CBR is a RAR ("Rar!\x1a\x07").
 * Google Drive answering with an error page (HTML or JSON) is told apart from a file that is simply
 * not what its name says. A comic whose name says CBR but is really a ZIP (or the other way round),
 * which is common, is accepted under its true format instead of being refused.
 */
export type SignatureCheck =
  | { ok: true; format: "pdf" | "epub" | "cbr" | "cbz"; name: string; type: string }
  | { ok: false; reason: "ERROR_PAGE" | "WRONG_FORMAT" };

const MIME = { pdf: "application/pdf", epub: "application/epub+zip", cbr: "application/x-cbr", cbz: "application/x-cbz" } as const;

export function checkBookSignature(head: Uint8Array, name: string): SignatureCheck {
  const extension = /\.(pdf|epub|cbr|cbz)$/i.exec(name)?.[1]?.toLowerCase() as keyof typeof MIME | undefined;
  const text = new TextDecoder("latin1").decode(head.subarray(0, 1024));
  const zip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  const rar = head[0] === 0x52 && head[1] === 0x61 && head[2] === 0x72 && head[3] === 0x21 && head[4] === 0x1a && head[5] === 0x07;
  // A PDF may carry a few bytes (a BOM, whitespace) before its header; readers accept it within 1 KB.
  const pdf = text.includes("%PDF-");
  const accept = (format: keyof typeof MIME): SignatureCheck => ({ ok: true, format, name: extension === format ? name : name.replace(/\.[^.]+$/, `.${format}`), type: MIME[format] });
  if (extension === "pdf" && pdf) return accept("pdf");
  if (extension === "epub" && zip) return accept("epub");
  if ((extension === "cbr" || extension === "cbz") && rar) return accept("cbr");
  if ((extension === "cbr" || extension === "cbz") && zip) return accept("cbz");
  // Google's "Sorry...", quota and sign-in pages, or an API error, instead of the file.
  if (/^\s*(<!doctype|<html|<\?xml|<head|<body|\{)/i.test(text) || /<html[\s>]/i.test(text)) return { ok: false, reason: "ERROR_PAGE" };
  return { ok: false, reason: "WRONG_FORMAT" };
}

/** True for a response Google sends instead of a file (its error and sign-in pages, API errors). */
export function looksLikeErrorResponse(contentType: string | null): boolean {
  return /^\s*(text\/html|application\/json|text\/xml|application\/xml)/i.test(contentType ?? "");
}

/**
 * Waits before trying again: `delay` ms, and, while the device says it is offline, until the
 * network is back (Wi-Fi or mobile data, whichever comes) or `maxOffline` ms pass. Any network
 * change Android reports wakes it at once, so a switch between Wi-Fi and 4G/5G resumes right away.
 */
export async function waitForNetwork(signal: AbortSignal, delay: number, maxOffline = 60_000): Promise<void> {
  const offline = (): boolean => typeof navigator !== "undefined" && navigator.onLine === false;
  await new Promise<void>((resolve, reject) => {
    let stop = (): void => undefined;
    const finish = (): void => { stop(); resolve(); };
    const abort = (): void => { stop(); reject(new DOMException("Download cancelado.", "AbortError")); };
    const timer = setTimeout(() => { if (!offline()) finish(); else { clearTimeout(limit); limit = setTimeout(finish, maxOffline); } }, delay);
    let limit: ReturnType<typeof setTimeout> = setTimeout(() => undefined, 0);
    const online = (): void => { if (!offline()) finish(); };
    const stopNative = NativeNetworkDiagnostics.onChange(value => { if (value.transport && value.transport !== "none" && !offline()) finish(); });
    if (typeof window !== "undefined") window.addEventListener("online", online);
    signal.addEventListener("abort", abort, { once: true });
    stop = (): void => { clearTimeout(timer); clearTimeout(limit); stopNative(); signal.removeEventListener("abort", abort); if (typeof window !== "undefined") window.removeEventListener("online", online); };
  });
}
