import { I18nManager } from "../i18n/I18nManager";
import { BookDownloadError, StartTelemetry } from "../diagnostics/StartTelemetry";
import { GoogleDriveAuthorizationError, GoogleDriveAuthorizationProvider } from "../services/GoogleDriveAuthorizationProvider";
import { GoogleIdentityServices } from "../services/GoogleIdentityServices";
import { NativeGoogleDriveAuthorization } from "../services/NativeGoogleDriveAuthorization";
import { DriveNetworkLog, driveRequestKind } from "../diagnostics/DriveNetworkLog";
import { PublicGoogleDriveTransport, TIMED_OUT_SIGNALS, requestFailure, type PublicDriveRequestFailure } from "./PublicGoogleDriveTransport";
import { checkBookSignature, looksLikeErrorResponse, waitForNetwork } from "./DriveFileSignature";
import { NativeNetworkDiagnostics } from "../services/NativeNetworkDiagnostics";
export interface GoogleLibraryFile { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string; resourceKey?: string;
  /** Only on a Drive shortcut, before it is resolved to the file it points to. */
  shortcutDetails?: { targetId?: string; targetMimeType?: string; targetResourceKey?: string };
  /** Drive's own short-lived thumbnail URL (hours), when Drive rendered one. */
  thumbnailLink?: string; hasThumbnail?: boolean; }
class GoogleDriveRequestError extends Error {
  public constructor(public readonly status: number, public readonly reason?: string, cause?: unknown) { super("Google Drive request failed"); this.name = "GoogleDriveRequestError"; Object.defineProperty(this, "cause", { value: cause, enumerable: false }); }
}
export class GoogleDriveAccessError extends Error {
  public constructor(public readonly code: "DRIVE_ACCOUNT_NOT_AUTHORIZED" | "DRIVE_FOLDER_FORBIDDEN" | "DRIVE_ITEM_NOT_FOUND" | "DRIVE_CONNECTION_FAILED" | "DRIVE_PUBLIC_KEY_REJECTED" | "DRIVE_RATE_LIMITED" | "DRIVE_DOWNLOAD_REQUIRES_AUTH") { super(code); this.name = "GoogleDriveAccessError"; }
}
export class GoogleDriveLibraryService {
  public static readonly FOLDER = "application/vnd.google-apps.folder";
  /** Largest catalog.json accepted (characters): ~4 KB per record leaves room for ~8000 books. */
  public static readonly MAX_CATALOG_CHARS = 32 * 1024 * 1024;
  /** Largest book file the app downloads (the whole file is held in memory while it arrives). */
  public static readonly MAX_BOOK_BYTES = 256 * 1024 * 1024;
  /** How long a book download may receive nothing before it counts as stalled. */
  public static readonly DOWNLOAD_STALL_MS = 45_000;
  private token = ""; private expires = 0; private loading: Promise<void> | null = null;
  private readonly downloads = new Map<string, Promise<File>>();
  private readonly authorization: GoogleDriveAuthorizationProvider;
  private readonly publicTransport: PublicGoogleDriveTransport;
  // Keep Window as the receiver on Android WebView. Passing bare `fetch` and invoking it
  // as a class property throws "Illegal invocation" on some Chromium builds.
  public constructor(private readonly clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "", private readonly fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
    publicApiKey = import.meta.env?.VITE_GOOGLE_DRIVE_PUBLIC_API_KEY ?? "", publicIdentity?: ConstructorParameters<typeof PublicGoogleDriveTransport>[2]) {
    this.authorization = new GoogleDriveAuthorizationProvider(clientId);
    this.publicTransport = new PublicGoogleDriveTransport(publicApiKey, fetcher, publicIdentity);
  }
  public get configured(): boolean { return this.publicTransport.configured || this.authorization.configured; }
  /** A configured public transport can list public links without an OAuth token. */
  public get authorized(): boolean { return this.publicTransport.configured || (!!this.token && Date.now() < this.expires); }
  public get publicConfigured(): boolean { return this.publicTransport.configured; }
  private error(): Error { return new Error(I18nManager.shared.t("google.failed")); }
  public prepare(): Promise<void> {
    if (!this.configured) return Promise.reject(new Error(I18nManager.shared.t("google.notConfigured")));
    // Android must never load Google Identity Services in the embedded WebView.
    // The native plugin owns consent and returns the short-lived Drive token.
    if (this.publicTransport.configured || NativeGoogleDriveAuthorization.available || (this.authorization.configured && !this.clientId)) return Promise.resolve();
    return this.loading ??= GoogleIdentityServices.load().then(() => undefined).catch(() => { this.loading = null; throw this.error(); });
  }
  /** Called by the explicit Connect button; native Android uses Google Identity. */
  public async connect(): Promise<void> {
    try { this.token = await this.authorization.accessToken(); this.expires = Date.now() + 55 * 60_000; }
    catch (error) {
      if (error instanceof GoogleDriveAuthorizationError && (error.code === "GOOGLE_OAUTH_ACCESS_DENIED" || error.code === "GOOGLE_OAUTH_CANCELLED")) throw new GoogleDriveAccessError("DRIVE_ACCOUNT_NOT_AUTHORIZED");
      throw new GoogleDriveAccessError("DRIVE_CONNECTION_FAILED");
    }
  }
  public dispose(): void { this.token = ""; this.expires = 0; this.authorization.clear(); }
  private async request(path: string, signal: AbortSignal, resource?: { id: string; key?: string }, extra: Record<string, string> = {}, allowInteractivePrivateFallback = false): Promise<Response> {
    // A link shared as “anyone with the link” is always attempted through the independent
    // API-key transport first. This deliberately has no bearer token, so public folders do
    // not cause the restricted Drive consent screen to appear.
    if (this.publicTransport.configured) {
      const publicResponse = await this.publicTransport.request(path, signal, resource, extra);
      if (publicResponse.ok) return publicResponse;
      const failure = await PublicGoogleDriveTransport.failure(publicResponse);
      if (!this.authorizedPrivate() && (!allowInteractivePrivateFallback || !this.mayUsePrivateFallback(failure))) throw new GoogleDriveRequestError(failure.status, failure.reason);
      // A private/unshared link is retried only via the pre-existing native OAuth transport.
      // Invalid/restricted keys, quota, and network errors never prompt for Drive access.
      if (!this.authorizedPrivate()) await this.connect();
    }
    if (!this.authorizedPrivate()) throw this.error();
    const headers: Record<string, string> = { ...extra, Authorization: `Bearer ${this.token}` };
    if (resource?.key) headers["X-Goog-Drive-Resource-Keys"] = `${resource.id}/${resource.key}`;
    const started = Date.now(), request = driveRequestKind(path);
    let response: Response;
    try {
      response = await this.fetcher(`https://www.googleapis.com/drive/v3/${path}`, {
        headers, signal, credentials: "omit", referrerPolicy: "no-referrer",
      });
    } catch (error) { DriveNetworkLog.record({ request, transport: "private", outcome: requestFailure(error, signal), ms: Date.now() - started }); throw error; }
    if (response.status === 401) this.dispose();
    if (!response.ok) {
      const failure = await PublicGoogleDriveTransport.failure(response);
      DriveNetworkLog.record({ request, transport: "private", outcome: "http", status: failure.status, reason: failure.reason, ms: Date.now() - started });
      throw new GoogleDriveRequestError(response.status, failure.reason);
    }
    DriveNetworkLog.record({ request, transport: "private", outcome: "ok", status: response.status, ms: Date.now() - started }); return response;
  }
  /**
   * How a native player reads files' media straight from Drive: the request headers common to
   * every file (the public API-key transport, or the current private-session token when
   * `privateSession` is asked for after a public read was refused), and each file's URL with
   * its own resource-key header. Null when neither is available; this never asks for consent.
   */
  public async mediaAccess(privateSession = false): Promise<{ headers: Record<string, string>; file: (file: Pick<GoogleLibraryFile, "id" | "resourceKey">) => { uri: string; headers: Record<string, string> } } | null> {
    let headers: Record<string, string>;
    if (!privateSession && this.publicTransport.configured) headers = await this.publicTransport.headers();
    else if (this.authorizedPrivate()) headers = { Authorization: `Bearer ${this.token}` };
    else return null;
    return { headers, file: file => ({
      uri: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
      headers: file.resourceKey ? { "X-Goog-Drive-Resource-Keys": `${file.id}/${file.resourceKey}` } : {} as Record<string, string>,
    }) };
  }
  /** Whether a refused public read can be retried with a private session already granted. */
  public get privateSessionReady(): boolean { return this.authorizedPrivate(); }
  private authorizedPrivate(): boolean { return !!this.token && Date.now() < this.expires; }
  private mayUsePrivateFallback(failure: PublicDriveRequestFailure): boolean {
    if (failure.status === 404) return true;
    if (failure.status !== 403) return false;
    // Only content-visibility denials may be made accessible by a user consent. A rejected
    // Android key, a disabled API, or a quota denial must be shown as such instead.
    return ["insufficientFilePermissions", "insufficientPermissions", "notFound", "fileNotFound"].includes(failure.reason ?? "");
  }
  public async list(id: string, key: string | undefined, signal: AbortSignal, pageToken?: string): Promise<{ files: GoogleLibraryFile[]; nextPageToken?: string }> {
    const result = await this.listRaw(id, key, signal, pageToken);
    return { ...result, files: result.files.filter(file => file.mimeType === GoogleDriveLibraryService.FOLDER || /\.(pdf|epub|cbr|cbz)$/i.test(file.name)) };
  }
  /** Metadata-only folder page used by the local structured-catalog resolver. It is still
   * the official authenticated Drive API; callers must never scrape the Drive HTML UI. */
  public async listRaw(id: string, key: string | undefined, signal: AbortSignal, pageToken?: string, pageSize = 100): Promise<{ files: GoogleLibraryFile[]; nextPageToken?: string }> {
    if (!/^[\w-]+$/.test(id)) throw this.error();
    const timed = portableTimeout(signal, 30_000);
    try {
      const folder = await (await this.request(`files/${encodeURIComponent(id)}?fields=mimeType&supportsAllDrives=true`, timed.signal, { id, key }, {}, true)).json() as GoogleLibraryFile;
      if (folder.mimeType !== GoogleDriveLibraryService.FOLDER) throw this.error();
      const query = new URLSearchParams({ q: `'${id}' in parents and trashed=false`, pageSize: String(Math.min(1000, Math.max(1, pageSize))),
        fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,resourceKey,thumbnailLink,hasThumbnail,shortcutDetails(targetId,targetMimeType,targetResourceKey))", orderBy: "folder,name_natural", supportsAllDrives: "true", includeItemsFromAllDrives: "true" });
      if (pageToken) query.set("pageToken", pageToken);
      const result = await (await this.request(`files?${query}`, timed.signal, { id, key })).json() as { files: GoogleLibraryFile[]; nextPageToken?: string };
      return { ...result, files: Array.isArray(result.files) ? result.files.flatMap(resolveShortcut) : [] };
    } catch (error) { throw this.readFailure(error, timed.timedOut, signal); }
    finally { timed.dispose(); }
  }
  /** A byte range of a file (inclusive end), for reading only what a cover needs - for
   *  instance a CBZ's central directory and first image - never the whole file. */
  public async range(file: Pick<GoogleLibraryFile, "id" | "resourceKey">, start: number, end: number, signal: AbortSignal): Promise<{ bytes: Uint8Array; total: number | null }> {
    if (!/^[\w-]+$/.test(file.id) || start < 0 || end < start) throw this.error();
    const timed = portableTimeout(signal, 30_000);
    try {
      const response = await this.request(`files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, timed.signal, { id: file.id, key: file.resourceKey }, { Range: `bytes=${start}-${end}` });
      const total = Number(/\/(\d+)$/.exec(response.headers.get("content-range") ?? "")?.[1]) || null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      // A server that ignores Range sends the whole file: refuse instead of keeping it.
      if (response.status !== 206 && bytes.length > end - start + 1) throw new Error("DRIVE_RANGE_UNSUPPORTED");
      return { bytes, total };
    } catch (error) { if (error instanceof GoogleDriveRequestError) throw this.accessError(error.status, error.reason); throw error; }
    finally { timed.dispose(); }
  }
  /** A fresh thumbnail link: the one from the listing expires after a few hours. */
  public async thumbnailLink(file: Pick<GoogleLibraryFile, "id" | "resourceKey">, signal: AbortSignal): Promise<string | null> {
    if (!/^[\w-]+$/.test(file.id)) throw this.error();
    const timed = portableTimeout(signal, 30_000);
    try {
      const value = await (await this.request(`files/${encodeURIComponent(file.id)}?fields=thumbnailLink&supportsAllDrives=true`, timed.signal, { id: file.id, key: file.resourceKey })).json() as { thumbnailLink?: string };
      return value.thumbnailLink ?? null;
    } catch (error) { if (error instanceof GoogleDriveRequestError) throw this.accessError(error.status, error.reason); throw error; }
    finally { timed.dispose(); }
  }
  /** Finds a small structural file without guessing where it lands in paginated order. */
  public async childNamed(folderId: string, name: string, key: string | undefined, signal: AbortSignal): Promise<GoogleLibraryFile | null> {
    if (!/^[\w-]+$/.test(folderId) || !name || name.length > 255) throw this.error();
    const timed = portableTimeout(signal, 30_000);
    try {
      const query = new URLSearchParams({ q: `'${folderId}' in parents and name = '${name.replace(/'/g, "\\'")}' and trashed=false`, pageSize: "2",
        fields: "files(id,name,mimeType,size,modifiedTime,resourceKey)", supportsAllDrives: "true", includeItemsFromAllDrives: "true" });
      const result = await (await this.request(`files?${query}`, timed.signal, { id: folderId, key })).json() as { files?: GoogleLibraryFile[] };
      return result.files?.[0] ?? null;
    } catch (error) { throw this.readFailure(error, timed.timedOut, signal); }
    finally { timed.dispose(); }
  }
  /** Reads a small Drive metadata document locally. Catalogs never pass through a server. */
  public async json(file: GoogleLibraryFile, signal: AbortSignal): Promise<unknown> {
    if (!/\.json$/i.test(file.name)) throw new Error("DRIVE_CATALOG_NOT_JSON");
    // A catalog of a few thousand books with synopses is several MB (Romance: 4234 records,
    // 8.5 MB); slow mobile links need more than the usual 30 s to bring it.
    const timed = portableTimeout(signal, 120_000);
    try {
      const response = await this.request(`files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, timed.signal, { id: file.id, key: file.resourceKey });
      const body = await response.text();
      if (body.length > GoogleDriveLibraryService.MAX_CATALOG_CHARS) throw new Error("DRIVE_CATALOG_TOO_LARGE");
      if (/^\s*(?:<!doctype|<html|<head)/i.test(body)) throw new Error("DRIVE_CATALOG_INVALID");
      try { return JSON.parse(body) as unknown; } catch { throw new Error("DRIVE_CATALOG_INVALID"); }
    } catch (error) { throw this.readFailure(error, timed.timedOut, signal); }
    finally { timed.dispose(); }
  }
  /** Read the canonical name and type before importing a shared file URL. */
  public async metadata(id: string, key: string | undefined, signal: AbortSignal): Promise<GoogleLibraryFile> {
    if (!/^[\w-]+$/.test(id)) throw this.error();
    const timed = portableTimeout(signal, 30_000);
    try {
      const file = await (await this.request(`files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,modifiedTime,resourceKey&supportsAllDrives=true`, timed.signal, { id, key }, {}, true)).json() as GoogleLibraryFile;
      if (!file.id || !file.name || (file.mimeType !== GoogleDriveLibraryService.FOLDER && !/\.(pdf|epub|cbr|cbz)$/i.test(file.name))) throw this.error();
      return file;
    } catch (error) { throw this.readFailure(error, timed.timedOut, signal); }
    finally { timed.dispose(); }
  }
  public async download(file: GoogleLibraryFile, signal: AbortSignal, progress: (percent: number | null) => void): Promise<File> {
    if (this.downloads.has(file.id)) throw new BookDownloadError("DOWNLOAD_ALREADY_RUNNING", "PREPARING", file.id);
    const job = this.downloadWithRetry(file, signal, progress).finally(() => this.downloads.delete(file.id));
    this.downloads.set(file.id, job); return job;
  }
  /** Downloads one audiobook chapter only after the user presses Play. This remains
   * separate from the stricter book reader download validation. */
  public async downloadAudio(file: GoogleLibraryFile, signal: AbortSignal, progress: (percent: number | null) => void): Promise<File> {
    if (this.downloads.has(file.id)) throw new BookDownloadError("DOWNLOAD_ALREADY_RUNNING", "PREPARING", file.id);
    const job = this.downloadAudioWithRetry(file, signal, progress).finally(() => this.downloads.delete(file.id));
    this.downloads.set(file.id, job); return job;
  }
  private async downloadAudioWithRetry(file: GoogleLibraryFile, signal: AbortSignal, progress: (percent: number | null) => void): Promise<File> {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await this.downloadAudioOnce(file, signal, progress); }
      catch (error) { last = error; if (!(error instanceof BookDownloadError) || !error.retryable || signal.aborted || attempt === 2) throw error; await new Promise<void>(resolve => setTimeout(resolve, 250 * (attempt + 1))); }
    }
    throw last;
  }
  private async downloadAudioOnce(file: GoogleLibraryFile, signal: AbortSignal, progress: (percent: number | null) => void): Promise<File> {
    const max = 512 * 1024 * 1024, size = Number(file.size) || 0;
    if (size > max || !/\.(mp3|m4a|m4b|aac|ogg|opus|wav|flac)$/i.test(file.name)) throw new BookDownloadError("EPUB_INVALID", "VALIDATING", file.id);
    const endpoint = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}`;
    StartTelemetry.request(file.id, endpoint, "DOWNLOADING");
    const timed = portableTimeout(signal, 180_000);
    try {
      const response = await this.request(`files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, timed.signal, { id: file.id, key: file.resourceKey });
      const reader = response.body?.getReader(); if (!reader) throw new BookDownloadError("MOBILE_API_UNSUPPORTED", "DOWNLOADING", file.id);
      progress(size ? 0 : null); let bytes = 0; const chunks: BlobPart[] = [];
      try { while (true) { assertNotAborted(timed.signal); const { done, value } = await reader.read(); if (done) break;
        bytes += value.byteLength; if (bytes > max) throw new BookDownloadError("EPUB_INVALID", "VALIDATING", file.id);
        chunks.push(new Uint8Array(value).buffer); progress(size ? Math.min(100, Math.round(bytes / size * 100)) : null);
      } } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      assertNotAborted(timed.signal); if (size && bytes !== size) throw new BookDownloadError("DOWNLOAD_NETWORK_FAILED", "DOWNLOADING", file.id, undefined, true);
      StartTelemetry.request(file.id, endpoint, "VALIDATING"); return new File(chunks, file.name, { type: file.mimeType || audioMime(file.name) });
    } catch (error) { const typed = this.classifyDownloadError(error, file.id, timed.timedOut); StartTelemetry.failed(file.id, endpoint, typed.stage, error, typed.status); throw typed; }
    finally { timed.dispose(); }
  }
  /** Waits between tries (more each time); offline, a try also waits for the network to come back. */
  public static RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000, 6_000, 10_000];
  /**
   * A try that got no answer at all - the connection dropped or was refused before Drive replied
   * (DOWNLOAD_CORS_FAILED, DOWNLOAD_NETWORK_FAILED, DOWNLOAD_TIMEOUT) - is usually a moment of the network:
   * after the tries above it gets these few more. Anything Drive did answer (an HTTP error, its "Sorry…"
   * page, a short file) keeps the tries above only. The download credit was reserved once, before the
   * first try, by whoever asked for the download: a try here never asks for another, and never a video.
   */
  public static NO_ANSWER_EXTRA_DELAYS_MS: readonly number[] = [20_000, 30_000];
  private static noAnswer(error: unknown): boolean {
    return error instanceof BookDownloadError && ["DOWNLOAD_CORS_FAILED", "DOWNLOAD_NETWORK_FAILED", "DOWNLOAD_TIMEOUT"].includes(error.code);
  }
  private async downloadWithRetry(file: GoogleLibraryFile, signal: AbortSignal, progress: (percent: number | null) => void): Promise<File> {
    // What already arrived survives a dropped connection: the next try asks Drive for the rest only.
    const partial: PartialDownload = { chunks: [], bytes: 0 };
    for (let attempt = 0; ; attempt++) {
      const started = Date.now();
      try { return await this.downloadOnce(file, signal, progress, partial, attempt); }
      catch (error) {
        const base = GoogleDriveLibraryService.RETRY_DELAYS_MS;
        const delays = GoogleDriveLibraryService.noAnswer(error) ? [...base, ...GoogleDriveLibraryService.NO_ANSWER_EXTRA_DELAYS_MS] : base;
        const retry = error instanceof BookDownloadError && error.retryable && !signal.aborted && attempt < delays.length;
        // ms: how long the try lasted - a refusal answers at once, a dropped connection takes seconds.
        NativeNetworkDiagnostics.log(retry ? "DOWNLOAD_RETRY" : "DOWNLOAD_FAILED", { code: error instanceof BookDownloadError ? error.code : (error as Error)?.name ?? "unknown",
          status: error instanceof BookDownloadError ? error.status ?? null : null, attempt: attempt + 1, ms: Date.now() - started, received: partial.bytes, expected: Number(file.size) || null,
          online: typeof navigator === "undefined" ? null : navigator.onLine, format: /\.(pdf|epub|cbr|cbz)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "other" });
        if (!retry) throw error;
        await waitForNetwork(signal, delays[attempt]!);
      }
    }
  }
  private async downloadOnce(file: GoogleLibraryFile, signal: AbortSignal, progress: (percent: number | null) => void, partial: PartialDownload = { chunks: [], bytes: 0 }, attempt = 0): Promise<File> {
    const max = GoogleDriveLibraryService.MAX_BOOK_BYTES, listed = Number(file.size) || 0;
    if (!/\.(pdf|epub|cbr|cbz)$/i.test(file.name)) throw new BookDownloadError("EPUB_INVALID", "VALIDATING", file.id);
    if (listed > max) throw new BookDownloadError("DOWNLOAD_TOO_LARGE", "VALIDATING", file.id);
    const endpoint = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}`;
    StartTelemetry.request(file.id, endpoint, "DOWNLOADING");
    // A large book on a slow phone connection can take many minutes and still be healthy: the
    // download is given up only when the connection stops sending, never for its total time.
    const timed = stallTimeout(signal, GoogleDriveLibraryService.DOWNLOAD_STALL_MS);
    try {
      const resume: Record<string, string> = partial.bytes > 0 ? { Range: `bytes=${partial.bytes}-` } : {};
      const response = await this.request(`files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, timed.signal, { id: file.id, key: file.resourceKey }, resume);
      // Drive's error or sign-in page is never taken for the book.
      if (looksLikeErrorResponse(response.headers.get("content-type"))) { await response.body?.cancel().catch(() => undefined); throw new BookDownloadError("DOWNLOAD_INVALID_RESPONSE", "DOWNLOADING", file.id, response.status, true); }
      // Resumed only when Drive sends exactly the rest; anything else starts again from the first byte.
      const resumed = partial.bytes > 0 && response.status === 206 && new RegExp(`^bytes ${partial.bytes}-`).test(response.headers.get("content-range") ?? "");
      if (partial.bytes > 0 && !resumed) { partial.chunks = []; partial.bytes = 0; }
      if (attempt > 0) NativeNetworkDiagnostics.log("DOWNLOAD_RESUMED", { attempt: attempt + 1, fromByte: partial.bytes, status: response.status });
      const reader = response.body?.getReader(); if (!reader) throw new BookDownloadError("MOBILE_API_UNSUPPORTED", "DOWNLOADING", file.id);
      // The size Drive listed, or else the length of the response itself (when it is not
      // compressed); with either, a file that arrives short is never saved as a book.
      const size = listed || (expectedLength(response) ? expectedLength(response) + partial.bytes : 0);
      if (size > max) { await reader.cancel().catch(() => undefined); throw new BookDownloadError("DOWNLOAD_TOO_LARGE", "VALIDATING", file.id); }
      progress(size ? Math.min(100, Math.round(partial.bytes / size * 100)) : null);
      try { while (true) { assertNotAborted(timed.signal); const { done, value } = await reader.read(); if (done) break;
        timed.touch(); partial.bytes += value.byteLength; if (partial.bytes > max) throw new BookDownloadError("DOWNLOAD_TOO_LARGE", "VALIDATING", file.id);
        partial.chunks.push(new Uint8Array(value).buffer); progress(size ? Math.min(100, Math.round(partial.bytes / size * 100)) : null);
      } } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      assertNotAborted(timed.signal);
      if (size && partial.bytes < size) throw new BookDownloadError("DOWNLOAD_INCOMPLETE", "DOWNLOADING", file.id, undefined, true);
      // More than announced: something else was appended. Start over rather than keep it.
      if (size && partial.bytes > size) { partial.chunks = []; partial.bytes = 0; throw new BookDownloadError("DOWNLOAD_INCOMPLETE", "DOWNLOADING", file.id, undefined, true); }
      StartTelemetry.request(file.id, endpoint, "VALIDATING");
      // The bytes say what the file is, whatever Drive and its name claim.
      const head = new Uint8Array(await new Blob(partial.chunks.slice(0, 4)).slice(0, 1024).arrayBuffer());
      const checked = checkBookSignature(head, file.name);
      if (!checked.ok) {
        partial.chunks = []; partial.bytes = 0;
        if (checked.reason === "ERROR_PAGE") throw new BookDownloadError("DOWNLOAD_INVALID_RESPONSE", "VALIDATING", file.id, undefined, true);
        throw new BookDownloadError("FILE_FORMAT_MISMATCH", "VALIDATING", file.id);
      }
      if (checked.name !== file.name) NativeNetworkDiagnostics.log("DOWNLOAD_FORMAT_CORRECTED", { from: /\.([^.]+)$/.exec(file.name)?.[1] ?? "", to: checked.format });
      NativeNetworkDiagnostics.log("DOWNLOAD_COMPLETE", { bytes: partial.bytes, attempts: attempt + 1, format: checked.format });
      const book = new File(partial.chunks, checked.name, { type: checked.type });
      // The file holds its own copy: the received pieces are let go at once (a large comic is not kept twice).
      partial.chunks = []; return book;
    } catch (error) {
      const typed = this.classifyDownloadError(error, file.id, timed.timedOut);
      StartTelemetry.failed(file.id, endpoint, typed.stage, error, typed.status); throw typed;
    } finally { timed.dispose(); }
  }
  private classifyDownloadError(error: unknown, bookId: string, timedOut: boolean): BookDownloadError {
    if (error instanceof BookDownloadError) return error;
    // Drive has the item but will not give its bytes: a Google Docs file, or one Drive flagged.
    if (error instanceof GoogleDriveRequestError && ["fileNotDownloadable", "cannotDownloadFile", "cannotDownloadAbusiveFile"].includes(error.reason ?? "")) {
      return new BookDownloadError("DOWNLOAD_NOT_DOWNLOADABLE", "DOWNLOADING", bookId, error.status, false, error);
    }
    if (error instanceof GoogleDriveRequestError) {
      const code = error.status === 401 ? "DOWNLOAD_HTTP_401" : error.status === 403 ? "DOWNLOAD_HTTP_403" : error.status === 404 ? "DOWNLOAD_HTTP_404" : error.status === 429 ? "DOWNLOAD_HTTP_429" : "DOWNLOAD_URL_FAILED";
      return new BookDownloadError(code, "DOWNLOADING", bookId, error.status, error.status >= 500 || error.status === 429, error);
    }
    if (timedOut) return new BookDownloadError("DOWNLOAD_TIMEOUT", "DOWNLOADING", bookId, undefined, true, error);
    if (error instanceof DOMException && error.name === "AbortError") return new BookDownloadError("DOWNLOAD_NETWORK_FAILED", "DOWNLOADING", bookId, undefined, true, error);
    return new BookDownloadError(globalThis.navigator?.onLine === false ? "DOWNLOAD_NETWORK_FAILED" : "DOWNLOAD_CORS_FAILED", "DOWNLOADING", bookId, undefined, true, error);
  }
  /**
   * A listing, metadata or catalog read that failed. A request the network dropped, or that ran
   * out of time, says nothing about the folder: it is a connection failure to retry, never
   * "cancelled" and never a reason to treat the folder as empty. In the WebView, a refusal sent
   * without a CORS header (Google's "Sorry…" page) also arrives as a bare network error.
   */
  private readFailure(error: unknown, timedOut: boolean, signal: AbortSignal): unknown {
    if (error instanceof GoogleDriveRequestError) return this.accessError(error.status, error.reason);
    if (signal.aborted) return error;
    if (timedOut || error instanceof TypeError) return new GoogleDriveAccessError("DRIVE_CONNECTION_FAILED");
    return error;
  }
  private accessError(status: number, reason?: string): GoogleDriveAccessError {
    if (status === 429 || ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded", "automatedQueries"].includes(reason ?? "")) return new GoogleDriveAccessError("DRIVE_RATE_LIMITED");
    if (["keyInvalid", "accessNotConfigured", "ipRefererBlocked", "forbidden"].includes(reason ?? "")) return new GoogleDriveAccessError("DRIVE_PUBLIC_KEY_REJECTED");
    if (status === 401) return new GoogleDriveAccessError("DRIVE_ACCOUNT_NOT_AUTHORIZED");
    if (status === 403) return new GoogleDriveAccessError("DRIVE_FOLDER_FORBIDDEN");
    if (status === 404) return new GoogleDriveAccessError("DRIVE_ITEM_NOT_FOUND");
    return new GoogleDriveAccessError("DRIVE_CONNECTION_FAILED");
  }
}

/** Bytes already received for one file: kept across tries so a dropped connection resumes. */
interface PartialDownload { chunks: BlobPart[]; bytes: number }
function assertNotAborted(signal: AbortSignal): void { if (signal.aborted) throw new DOMException("Download cancelado.", "AbortError"); }
function audioMime(name: string): string {
  const extension = name.split(".").pop()?.toLocaleLowerCase("en-US");
  return extension === "mp3" ? "audio/mpeg" : extension === "m4a" || extension === "m4b" ? "audio/mp4" : extension === "flac" ? "audio/flac" : extension === "aac" ? "audio/aac" : extension === "wav" ? "audio/wav" : extension === "opus" ? "audio/ogg; codecs=opus" : "audio/ogg";
}
/** A Drive shortcut stands for the file it points to: that file is what is listed, opened and
 *  downloaded (a shortcut has no bytes of its own). Shortcuts to folders, or to Google Docs files
 *  that cannot be downloaded, are left out. */
export function resolveShortcut(file: GoogleLibraryFile): GoogleLibraryFile[] {
  if (file.mimeType !== "application/vnd.google-apps.shortcut") return [file];
  const target = file.shortcutDetails;
  if (!target?.targetId || !target.targetMimeType || target.targetMimeType.startsWith("application/vnd.google-apps.")) return [];
  const { shortcutDetails: _shortcut, size: _size, ...rest } = file;
  return [{ ...rest, id: target.targetId, mimeType: target.targetMimeType, resourceKey: target.targetResourceKey }];
}
/** The length of a response body as it will be read, when the server says it and it is not compressed. */
function expectedLength(response: Response): number {
  if (response.headers.get("content-encoding")) return 0;
  const length = Number(response.headers.get("content-length"));
  return Number.isFinite(length) && length > 0 ? length : 0;
}
/** Aborts when `idleMilliseconds` pass with no `touch()` - nothing received - or when `parent` aborts. */
export function stallTimeout(parent: AbortSignal, idleMilliseconds: number): { signal: AbortSignal; timedOut: boolean; touch(): void; dispose(): void } {
  const controller = new AbortController(); let timedOut = false, timer: ReturnType<typeof setTimeout> | undefined;
  const abort = (): void => controller.abort(); parent.addEventListener("abort", abort, { once: true });
  const arm = (): void => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; controller.abort(); }, idleMilliseconds); };
  arm();
  return { signal: controller.signal, get timedOut() { return timedOut; }, touch: arm, dispose: () => { clearTimeout(timer); parent.removeEventListener("abort", abort); } };
}
function portableTimeout(parent: AbortSignal, milliseconds: number): { signal: AbortSignal; timedOut: boolean; dispose(): void } {
  const controller = new AbortController(); let timedOut = false;
  const abort = (): void => controller.abort(); parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; TIMED_OUT_SIGNALS.add(controller.signal); controller.abort(); }, milliseconds);
  return { signal: controller.signal, get timedOut() { return timedOut; }, dispose: () => { clearTimeout(timer); parent.removeEventListener("abort", abort); } };
}
