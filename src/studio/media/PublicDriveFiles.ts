import { PublicGoogleDriveTransport } from "../../external/PublicGoogleDriveTransport";
import { GoogleDriveUrlParser } from "../../importers/GoogleDriveUrlParser";

/** Why a Google Drive link could not be read (each has its own message in the Estúdio). */
export type PublicDriveError = "INVALID_LINK" | "NOT_CONFIGURED" | "KEY_REJECTED" | "NOT_PUBLIC" | "NOT_FOUND" | "EMPTY" | "TOO_LARGE" | "NETWORK" | "FAILED";

export class PublicDriveFailure extends Error {
  public constructor(public readonly code: PublicDriveError) { super(code); this.name = "PublicDriveFailure"; }
}

/** One file of the link: what Google says about it (no bytes yet). */
export interface DriveFileInfo { readonly id: string; readonly name: string; readonly mimeType: string; readonly size: number | null; readonly resourceKey?: string }

/** A link read: a file, or a folder and the files directly inside it. */
export interface DriveLink { readonly kind: "file" | "folder"; readonly id: string; readonly resourceKey?: string }

type Transport = Pick<PublicGoogleDriveTransport, "configured" | "request">;

/**
 * Files shared on Google Drive as "anyone with the link", read with Lumeo Web's public key: no
 * Google sign-in, no access to the person's other files, and nothing sent anywhere but Google.
 * Used by the Estúdio to import pages (PDF, CBZ, CBR, EPUB, pictures) and to check, before
 * publishing, that a work's link really opens for readers.
 */
export class PublicDriveFiles {
  /** The largest file brought in through a link: the browser holds it whole while it is read. */
  public static readonly MAX_BYTES = 150 * 1024 * 1024;
  /** The most files taken from one folder. */
  public static readonly MAX_FILES = 60;
  private static readonly FOLDER = "application/vnd.google-apps.folder";

  public constructor(private readonly transport: Transport = new PublicGoogleDriveTransport(),
    /** Which files the caller can use (the others in a folder are left out). */
    private readonly accepts: (file: { name: string; mimeType: string }) => boolean = () => true) {}

  public get configured(): boolean { return this.transport.configured; }

  /** A file or folder link (with its resourcekey, for older shared files); anything else is refused. */
  public static parse(value: string): DriveLink {
    const text = value.trim();
    const parsed = new GoogleDriveUrlParser().parse(text);
    let resourceKey: string | undefined;
    try { resourceKey = new URL(text).searchParams.get("resourcekey") ?? undefined; } catch { resourceKey = undefined; }
    const key = resourceKey && /^[\w-]{1,200}$/.test(resourceKey) ? { resourceKey } : {};
    if (parsed.kind === "file") return { kind: "file", id: parsed.fileId, ...key };
    if (parsed.kind === "folder") return { kind: "folder", id: parsed.folderId, ...key };
    throw new PublicDriveFailure("INVALID_LINK");
  }

  /** The usable files behind a link, by name (a folder: only the files directly inside it). */
  public async list(value: string, signal: AbortSignal = new AbortController().signal): Promise<DriveFileInfo[]> {
    const link = PublicDriveFiles.parse(value);
    if (!this.configured) throw new PublicDriveFailure("NOT_CONFIGURED");
    const resource = { id: link.id, ...(link.resourceKey ? { key: link.resourceKey } : {}) };
    const meta = await this.json<{ id: string; name: string; mimeType: string; size?: string; resourceKey?: string }>(
      `files/${encodeURIComponent(link.id)}?fields=id,name,mimeType,size,resourceKey&supportsAllDrives=true`, signal, resource);
    let files: DriveFileInfo[];
    if (meta.mimeType === PublicDriveFiles.FOLDER) {
      files = [];
      let page: string | undefined;
      do {
        const query = new URLSearchParams({ q: `'${link.id}' in parents and trashed=false`, fields: "nextPageToken,files(id,name,mimeType,size,resourceKey)",
          pageSize: "200", orderBy: "name_natural", supportsAllDrives: "true", includeItemsFromAllDrives: "true", ...(page ? { pageToken: page } : {}) });
        const body = await this.json<{ files?: Array<{ id: string; name: string; mimeType: string; size?: string; resourceKey?: string }>; nextPageToken?: string }>(`files?${query}`, signal, resource);
        files.push(...(body.files ?? []).filter(file => file.mimeType !== PublicDriveFiles.FOLDER).map(PublicDriveFiles.info));
        page = body.nextPageToken;
      } while (page && files.length < PublicDriveFiles.MAX_FILES * 4);
    } else files = [PublicDriveFiles.info(meta)];
    const usable = files.filter(file => this.accepts(file)).slice(0, PublicDriveFiles.MAX_FILES);
    if (!usable.length) throw new PublicDriveFailure("EMPTY");
    if (usable.some(file => file.size !== null && file.size > PublicDriveFiles.MAX_BYTES)) throw new PublicDriveFailure("TOO_LARGE");
    return usable;
  }

  /** One file's bytes, as a File the Estúdio's importers read like one chosen on the device. */
  public async download(file: DriveFileInfo, signal: AbortSignal = new AbortController().signal): Promise<File> {
    const response = await this.call(`files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, signal, { id: file.id, ...(file.resourceKey ? { key: file.resourceKey } : {}) });
    const blob = await response.blob();
    if (blob.size > PublicDriveFiles.MAX_BYTES) throw new PublicDriveFailure("TOO_LARGE");
    return new File([blob], file.name, { type: file.mimeType || blob.type });
  }

  /**
   * Whether a work's link opens for anyone: "public", "not-public" (Google refused it, or it does
   * not exist), or "unknown" (the key is missing or refused, or the network failed: the link is
   * kept and the moderators check it).
   */
  public async check(value: string, signal: AbortSignal = new AbortController().signal): Promise<"public" | "not-public" | "unknown"> {
    const link = PublicDriveFiles.parse(value);
    if (!this.configured) return "unknown";
    try {
      await this.json(`files/${encodeURIComponent(link.id)}?fields=id&supportsAllDrives=true`, signal, { id: link.id, ...(link.resourceKey ? { key: link.resourceKey } : {}) });
      return "public";
    } catch (error) {
      const code = error instanceof PublicDriveFailure ? error.code : "FAILED";
      return code === "NOT_PUBLIC" || code === "NOT_FOUND" ? "not-public" : "unknown";
    }
  }

  private static info(file: { id: string; name: string; mimeType: string; size?: string; resourceKey?: string }): DriveFileInfo {
    const size = Number(file.size);
    return { id: file.id, name: file.name, mimeType: file.mimeType, size: Number.isFinite(size) && file.size !== undefined ? size : null, ...(file.resourceKey ? { resourceKey: file.resourceKey } : {}) };
  }

  private async json<T>(path: string, signal: AbortSignal, resource: { id: string; key?: string }): Promise<T> {
    return await (await this.call(path, signal, resource)).json() as T;
  }

  private async call(path: string, signal: AbortSignal, resource: { id: string; key?: string }): Promise<Response> {
    let response: Response;
    try { response = await this.transport.request(path, signal, resource); }
    catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof Error && error.message === "DRIVE_PUBLIC_API_KEY_NOT_CONFIGURED") throw new PublicDriveFailure("NOT_CONFIGURED");
      throw new PublicDriveFailure("NETWORK");
    }
    if (response.ok) return response;
    const failure = await PublicGoogleDriveTransport.failure(response);
    throw new PublicDriveFailure(PublicDriveFiles.classify(failure.status, failure.reason, failure.message));
  }

  /** Google's refusal, in the Estúdio's words (the same reading as the Explore library's). */
  public static classify(status: number, reason?: string, message?: string): PublicDriveError {
    if (["keyInvalid", "accessNotConfigured", "ipRefererBlocked", "forbidden", "API_KEY_INVALID", "API_KEY_HTTP_REFERRER_BLOCKED", "SERVICE_DISABLED"].includes(reason ?? "")
      || /permission denied on the service|api key|referer/i.test(message ?? "")) return "KEY_REJECTED";
    if (status === 401 || status === 403) return "NOT_PUBLIC";
    if (status === 404) return "NOT_FOUND";
    return "FAILED";
  }
}
