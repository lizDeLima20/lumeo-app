import { Capacitor, CapacitorHttp } from "@capacitor/core";
import type { GoogleDriveLibraryService, GoogleLibraryFile } from "../external/GoogleDriveLibraryService";

/** A comic cover read that failed: `transient` when trying again later can work (network, a
 *  timeout, Drive's rate limit or a server error), not when Drive refused the file itself. */
export class ComicRangeError extends Error {
  public constructor(code: string, public readonly transient: boolean, public readonly status = 0) { super(code); this.name = "ComicRangeError"; }
}

export type ComicRangeRead = (file: Pick<GoogleLibraryFile, "id" | "resourceKey">, start: number, end: number, signal: AbortSignal) => Promise<Uint8Array>;

type RangeDrive = Pick<GoogleDriveLibraryService, "mediaAccess" | "privateSessionReady" | "range">;

const RETRIES = 2;
const CONNECT_TIMEOUT_MS = 15_000;
const READ_TIMEOUT_MS = 20_000;
/** After Google's "automated queries" block, no request is sent for this long (doubling, capped). */
const BLOCK_PAUSE_MS = 2 * 60_000;
const BLOCK_PAUSE_MAX_MS = 10 * 60_000;

/**
 * Byte ranges of a Drive comic (CBZ/CBR) for its cover, read by Android's own HTTP client.
 *
 * Why (measured on the device): anonymous reads of a file's contents through the Drive API (the
 * public key) are throttled. A burst of the small reads a cover needs gets Google's "automated
 * queries" page - HTTP 403, after 5 to 9 seconds - for every comic. That page has no CORS header,
 * so in the WebView it only showed as a failed request (net::ERR_FAILED), the error was dropped
 * and the comic kept its placeholder. Natively the real answer is seen and acted on:
 *   - the Drive API first (public key and app identity, as the native audiobook player sends);
 *   - on the block, no API request at all for a while (2 minutes, doubling up to 10): reads go to
 *     the private session if one is already held (never asking for consent), else to Drive's
 *     public download address for files shared by link, which answers ranges normally;
 *   - a link that is not public: the private session, when held;
 *   - network errors, 429 and 5xx: tried again a limited number of times.
 * Off Android, the WebView path (drive.range), as before.
 */
export function comicRangeReader(drive: RangeDrive, native = Capacitor.isNativePlatform(), get: typeof CapacitorHttp.get = options => CapacitorHttp.get(options),
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): ComicRangeRead {
  if (!native) return async (file, start, end, signal) => (await drive.range(file, start, end, signal)).bytes;
  type Route = "api" | "private" | "web";
  const paused: Record<Route, { until: number; next: number }> = { api: { until: 0, next: BLOCK_PAUSE_MS }, private: { until: 0, next: BLOCK_PAUSE_MS }, web: { until: 0, next: BLOCK_PAUSE_MS } };
  const isPaused = (route: Route): boolean => Date.now() < paused[route].until;
  const once = async (file: Pick<GoogleLibraryFile, "id" | "resourceKey">, start: number, end: number, route: Route): Promise<Uint8Array> => {
    let url: string, headers: Record<string, string>;
    if (route === "web") {
      // Drive's own download address for a file shared by link: no key, no token.
      url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(file.id)}&export=download${file.resourceKey ? `&resourcekey=${encodeURIComponent(file.resourceKey)}` : ""}`;
      headers = {};
    } else {
      const access = await drive.mediaAccess(route === "private");
      if (!access) throw new ComicRangeError("DRIVE_MEDIA_UNAVAILABLE", false);
      const target = access.file(file); url = target.uri; headers = { ...access.headers, ...target.headers };
    }
    const response = await get({ url, headers: { ...headers, Range: `bytes=${start}-${end}` }, responseType: "arraybuffer", connectTimeout: CONNECT_TIMEOUT_MS, readTimeout: READ_TIMEOUT_MS })
      .catch(() => { throw new ComicRangeError("NETWORK", true); });
    const type = Object.entries(response.headers ?? {}).find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "";
    if ((response.status === 206 || response.status === 200) && !/text\/html/i.test(type)) {
      const bytes = decode(response.data);
      // A server that ignored the range sent the whole file: refused, as in drive.range.
      if (response.status === 200 && bytes.length > end - start + 1) throw new ComicRangeError("DRIVE_RANGE_UNSUPPORTED", false, 200);
      paused[route].next = BLOCK_PAUSE_MS;
      return bytes;
    }
    // Error bodies come as text (JSON from the API, HTML from Google's pages).
    const body = typeof response.data === "string" ? response.data.slice(0, 4096) : JSON.stringify(response.data ?? "").slice(0, 4096);
    if (response.status === 403 && /automated queries|unusual traffic|\/sorry\//i.test(body)) {
      const state = paused[route]; state.until = Date.now() + state.next; state.next = Math.min(BLOCK_PAUSE_MAX_MS, state.next * 2);
      throw new ComicRangeError("DRIVE_AUTOMATED_QUERY_BLOCK", true, 403);
    }
    // An HTML page instead of the file (a sign-in or warning page): not a file this way.
    if (response.status === 200) throw new ComicRangeError("DRIVE_NOT_A_FILE", false, 200);
    const limited = response.status === 429 || (response.status === 403 && /rateLimit|quotaExceeded/i.test(body));
    throw new ComicRangeError(`HTTP_${response.status}`, limited || response.status >= 500, response.status);
  };
  // After the API's block (or while it lasts): the private session when held, else the public address.
  const fallback = (file: Pick<GoogleLibraryFile, "id" | "resourceKey">, start: number, end: number): Promise<Uint8Array> => {
    const route: Route = drive.privateSessionReady && !isPaused("private") ? "private" : "web";
    if (isPaused(route)) throw new ComicRangeError("DRIVE_PAUSED_AFTER_BLOCK", true, 403);
    return once(file, start, end, route);
  };
  const attempt = async (file: Pick<GoogleLibraryFile, "id" | "resourceKey">, start: number, end: number): Promise<Uint8Array> => {
    if (isPaused("api")) return fallback(file, start, end);
    try { return await once(file, start, end, "api"); }
    catch (error) {
      if (!(error instanceof ComicRangeError)) throw error;
      if (error.message === "DRIVE_AUTOMATED_QUERY_BLOCK") return fallback(file, start, end);
      // A link that is not public: the private session, when one is already held.
      if ((error.status === 403 || error.status === 404) && !error.transient && drive.privateSessionReady) return once(file, start, end, "private");
      throw error;
    }
  };
  return async (file, start, end, signal) => {
    for (let tries = 0; ; tries++) {
      if (signal.aborted) throw new ComicRangeError("ABORTED", false);
      try { return await attempt(file, start, end); }
      catch (error) {
        // A block is never insisted on: the cover waits for a later try.
        if (error instanceof ComicRangeError && /DRIVE_(AUTOMATED_QUERY_BLOCK|PAUSED_AFTER_BLOCK)/.test(error.message)) throw error;
        if (!(error instanceof ComicRangeError) || !error.transient || tries >= RETRIES) throw error;
        await wait(400 * 3 ** tries);
      }
    }
  };
}

/** CapacitorHttp gives binary bodies as base64 text on Android. */
function decode(data: unknown): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data !== "string") return new Uint8Array();
  const binary = atob(data), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** How much of a comic archive one request brings at least. Each request costs about 2.5 s on
 *  Drive whatever its size (measured), so one read answers the small ones after it: the ZIP
 *  directory after its end record, the first RAR headers and the first page right after them. */
export const COMIC_READ_CHUNK = 1024 * 1024;

/**
 * Serves the many small reads of a cover walk from fewer, larger requests: each request brings at
 * least `chunk` bytes (never past the file's end), and what was already read is not asked again.
 */
export function bufferedComicReads(read: (start: number, end: number) => Promise<Uint8Array>, size: number, chunk = COMIC_READ_CHUNK): (start: number, end: number) => Promise<Uint8Array> {
  const pieces: Array<{ start: number; bytes: Uint8Array }> = [];
  return async (start, end) => {
    const held = pieces.find(piece => start >= piece.start && end < piece.start + piece.bytes.length);
    if (held) return held.bytes.subarray(start - held.start, end - held.start + 1);
    const bytes = await read(start, Math.min(size - 1, Math.max(end, start + chunk - 1)));
    pieces.push({ start, bytes });
    return bytes.subarray(0, Math.min(bytes.length, end - start + 1));
  };
}
