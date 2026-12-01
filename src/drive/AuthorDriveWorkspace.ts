import type { DriveTokenSource } from "./DriveAccounts";

/** The folders the Lumeo keeps in the author's own Drive. Found by appProperties, never by name. */
export type FeedFolder = "feedRoot" | "publicBooks" | "publicComics" | "privateProjects";
export const FEED_FOLDER_NAMES: Readonly<Record<FeedFolder, string>> = {
  feedRoot: "Lumeo — Meu Feed", publicBooks: "Meus Livros", publicComics: "Minhas HQs", privateProjects: "Projetos privados",
};
/** The folders whose content is published: public ("anyone with the link: reader"). Never the root or the private projects. */
export const PUBLIC_FOLDERS: ReadonlySet<FeedFolder> = new Set<FeedFolder>(["publicBooks", "publicComics"]);
export interface FeedFolders { readonly feedRoot: string; readonly publicBooks: string; readonly publicComics: string; readonly privateProjects: string }

export type DriveErrorCode = "DRIVE_DENIED" | "DRIVE_REAUTHORIZE" | "DRIVE_FULL" | "DRIVE_RATE_LIMITED" | "DRIVE_DOWNLOAD_LIMIT" | "DRIVE_ABUSIVE_FILE" | "DRIVE_NOT_FOUND" | "DRIVE_FAILED";
export class DriveWorkspaceError extends Error {
  public constructor(public readonly code: DriveErrorCode, public readonly status = 0) { super(code); this.name = "DriveWorkspaceError"; }
}

export interface DriveAccountInfo { email: string; permissionId: string; quota: { limit: number | null; usage: number } }
export interface DriveFile { readonly id: string; readonly md5: string | null; readonly version: string | null; readonly size: number; readonly viewUrl: string }
export interface PublishOptions {
  /** "public": anyone with the link can read (obras publicadas, capas, foto). "private": nobody but the author. */
  readonly visibility: "public" | "private";
  /** Where it goes: a book or comic folder; the root only for the author's public photo. */
  readonly folder: FeedFolder;
  /** Republishing: this file's content is replaced in place, so its id and link never change. */
  readonly replaceFileId?: string;
  /** Extra labels kept on the file (work id, project id, role). Not a security control. */
  readonly labels?: Record<string, string>;
}

export interface DriveListedFile { readonly id: string; readonly name: string; readonly version: string | null; readonly parent: string | null; readonly appProperties: Record<string, string> }
export interface RemoteProject { readonly projectId: string; readonly dataFileId: string; readonly folderId: string | null; readonly version: string | null; readonly updatedAt: string }

const API = "https://www.googleapis.com/drive/v3", UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";

/** sha256 of the bytes, as hex: the same content is never sent twice. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

/**
 * The author's own Google Drive as the Lumeo's storage ("Lumeo — Meu Feed": Meus Livros, Minhas
 * HQs, Projetos privados), with the narrowest permission (drive.file): the Lumeo sees only what it
 * created there. Nothing goes to Lumeo's servers. One workspace per connected Drive account.
 *
 * - Folders are recognized by `appProperties.lumeoRole`, so renaming or moving them breaks nothing;
 *   the plain "Lumeo" folder of the first version is adopted as the root instead of a second one.
 * - The same bytes (sha256 in appProperties) in the same folder are reused, never uploaded again.
 * - Republishing replaces the content of the same file: the id, the link and its sharing stay.
 * - "Meus Livros" and "Minhas HQs" are public folders ("anyone with the link: reader", to view and
 *   download), shared once when created and found again; whatever is published there is public too.
 *   "Lumeo — Meu Feed" and "Projetos privados" are never shared: sharing the root would open the
 *   private projects inside it (Drive permissions pass down to what a folder holds).
 * - Space is checked before sending; 401 renews the token once; 429/5xx wait and try again.
 */
export class AuthorDriveWorkspace {
  private folders: Promise<FeedFolders> | null = null;
  private token: string | null = null;

  public constructor(private readonly tokens: DriveTokenSource, private readonly account: string | null,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args), private readonly wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
    private readonly attempts = 5) {}

  // ---- HTTP with the account's token, renewal and backoff. ----------------------------------------

  private async request(url: string, init: RequestInit = {}, attempt = 0, renewed = false): Promise<Response> {
    this.token ??= await this.tokens.token(this.account).catch(() => { throw new DriveWorkspaceError("DRIVE_DENIED"); });
    const response = await this.fetcher(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${this.token}` } })
      .catch(() => { throw new DriveWorkspaceError("DRIVE_FAILED"); });
    if (response.ok) return response;
    const reason = await AuthorDriveWorkspace.reason(response);
    if (response.status === 401) {
      if (renewed) throw new DriveWorkspaceError("DRIVE_REAUTHORIZE", 401);
      this.token = await this.tokens.token(this.account, { refresh: this.token }).catch(() => { throw new DriveWorkspaceError("DRIVE_REAUTHORIZE", 401); });
      return this.request(url, init, attempt, true);
    }
    if (reason === "storageQuotaExceeded") throw new DriveWorkspaceError("DRIVE_FULL", response.status);
    if (reason === "downloadQuotaExceeded") throw new DriveWorkspaceError("DRIVE_DOWNLOAD_LIMIT", response.status);
    if (reason === "cannotDownloadAbusiveFile") throw new DriveWorkspaceError("DRIVE_ABUSIVE_FILE", response.status);
    const retryable = response.status === 429 || response.status >= 500 || reason === "rateLimitExceeded" || reason === "userRateLimitExceeded";
    if (retryable && attempt + 1 < this.attempts) {
      // Exponential backoff with jitter, as Google asks: 1s, 2s, 4s, 8s (+ up to 1s).
      await this.wait(2 ** attempt * 1000 + Math.floor(Math.random() * 1000));
      return this.request(url, init, attempt + 1, renewed);
    }
    if (retryable) throw new DriveWorkspaceError("DRIVE_RATE_LIMITED", response.status);
    if (response.status === 404) throw new DriveWorkspaceError("DRIVE_NOT_FOUND", 404);
    if (response.status === 403 && (reason === "insufficientPermissions" || reason === "insufficientFilePermissions")) throw new DriveWorkspaceError("DRIVE_DENIED", 403);
    throw new DriveWorkspaceError("DRIVE_FAILED", response.status);
  }

  private static async reason(response: Response): Promise<string> {
    try { const body = await response.clone().json() as { error?: { errors?: { reason?: string }[] } }; return body.error?.errors?.[0]?.reason ?? ""; } catch { return ""; }
  }

  private async json<T>(url: string, init: RequestInit = {}): Promise<T> { return await (await this.request(url, init)).json() as T; }

  // ---- Account and space. -------------------------------------------------------------------------

  /** Who this Drive account is and how much space it has (limit null: unlimited, as in some Workspace plans). */
  public async about(): Promise<DriveAccountInfo> {
    const value = await this.json<{ user?: { emailAddress?: string; permissionId?: string }; storageQuota?: { limit?: string; usage?: string } }>(
      `${API}/about?fields=user(emailAddress,permissionId),storageQuota(limit,usage)`);
    if (!value.user?.permissionId) throw new DriveWorkspaceError("DRIVE_FAILED");
    return { email: value.user.emailAddress ?? "", permissionId: value.user.permissionId,
      quota: { limit: value.storageQuota?.limit ? Number(value.storageQuota.limit) : null, usage: Number(value.storageQuota?.usage ?? 0) } };
  }

  /** Refuses before sending when the file (plus 10%) does not fit. */
  public async ensureSpace(bytes: number): Promise<void> {
    const { quota } = await this.about();
    if (quota.limit !== null && quota.limit - quota.usage < bytes * 1.1) throw new DriveWorkspaceError("DRIVE_FULL");
  }

  // ---- "Lumeo — Meu Feed". --------------------------------------------------------------------------

  private async find(query: string): Promise<{ id: string; name: string; createdTime?: string; appProperties?: Record<string, string> }[]> {
    const params = new URLSearchParams({ q: `${query} and trashed=false`, fields: "files(id,name,createdTime,appProperties)", orderBy: "createdTime", spaces: "drive", pageSize: "10" });
    return (await this.json<{ files?: { id: string; name: string; createdTime?: string; appProperties?: Record<string, string> }[] }>(`${API}/files?${params}`)).files ?? [];
  }

  private async createFolder(role: FeedFolder, parent: string | null): Promise<string> {
    const value = await this.json<{ id?: string }>(`${API}/files?fields=id`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: FEED_FOLDER_NAMES[role], mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}), appProperties: { lumeoRole: role } }) });
    if (!value.id) throw new DriveWorkspaceError("DRIVE_FAILED");
    return value.id;
  }

  /** The folder structure, created once and found again on any device. */
  public feed(): Promise<FeedFolders> {
    this.folders ??= this.buildFeed().catch(error => { this.folders = null; throw error; });
    return this.folders;
  }

  private async buildFeed(): Promise<FeedFolders> {
    let roots = await this.find(`appProperties has { key='lumeoRole' and value='feedRoot' } and mimeType='${FOLDER}'`);
    if (roots.length === 0) {
      // The first version made a plain "Lumeo" folder (drive.file: it can only be one this app made): adopt it.
      const older = await this.find(`name='Lumeo' and mimeType='${FOLDER}'`);
      if (older[0]) {
        await this.request(`${API}/files/${encodeURIComponent(older[0].id)}?fields=id`, { method: "PATCH", headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: FEED_FOLDER_NAMES.feedRoot, appProperties: { lumeoRole: "feedRoot" } }) });
        roots = [older[0]];
      }
    }
    // Two devices creating it at the same moment: the oldest one is the root (the list is by createdTime).
    const feedRoot = roots[0]?.id ?? await this.createFolder("feedRoot", null);
    const child = async (role: Exclude<FeedFolder, "feedRoot">): Promise<string> => {
      const found = (await this.find(`appProperties has { key='lumeoRole' and value='${role}' } and '${feedRoot}' in parents and mimeType='${FOLDER}'`))[0];
      const id = found?.id ?? await this.createFolder(role, feedRoot);
      // The publication folders are public from the start (marked once done, so no device shares them again).
      if (PUBLIC_FOLDERS.has(role) && found?.appProperties?.lumeoShared !== "1") {
        await this.share(id);
        await this.request(`${API}/files/${encodeURIComponent(id)}?fields=id`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ appProperties: { lumeoShared: "1" } }) });
      }
      return id;
    };
    return { feedRoot, publicBooks: await child("publicBooks"), publicComics: await child("publicComics"), privateProjects: await child("privateProjects") };
  }

  // ---- Files. -----------------------------------------------------------------------------------------

  /** Sends (or reuses, or replaces in place) a file in one of the feed folders. */
  public async publish(name: string, mimeType: string, bytes: Uint8Array, options: PublishOptions): Promise<DriveFile> {
    const folders = await this.feed();
    return this.putFile(folders[options.folder], name, mimeType, bytes, options);
  }

  /** The same, into any folder of the feed (a private project's folder). */
  public async putFile(parent: string, name: string, mimeType: string, bytes: Uint8Array, options: Omit<PublishOptions, "folder">): Promise<DriveFile> {
    const sha = await sha256Hex(bytes);
    const appProperties = { ...(options.labels ?? {}), lumeoSha256: sha, lumeoVisibility: options.visibility };
    let id: string;
    if (options.replaceFileId) {
      const current = await this.metadata(options.replaceFileId);
      if (current.sha === sha) id = options.replaceFileId;
      else { await this.ensureSpace(bytes.length); id = await this.upload(name, mimeType, bytes, { parent, appProperties, replace: options.replaceFileId }); }
    } else {
      const same = (await this.find(`appProperties has { key='lumeoSha256' and value='${sha}' } and '${parent}' in parents`))[0];
      if (same) id = same.id;
      else { await this.ensureSpace(bytes.length); id = await this.upload(name, mimeType, bytes, { parent, appProperties }); }
    }
    if (options.visibility === "public") await this.share(id);
    const meta = await this.metadata(id);
    return { id, md5: meta.md5, version: meta.version, size: meta.size, viewUrl: `https://drive.google.com/file/d/${id}/view` };
  }

  /** A private project's own folder in "Projetos privados" (found by its id, created once). */
  public async projectFolder(projectId: string, title: string): Promise<string> {
    const folders = await this.feed();
    const found = await this.find(`appProperties has { key='lumeoProjectId' and value='${projectId.replace(/'/g, "")}' } and '${folders.privateProjects}' in parents and mimeType='${FOLDER}'`);
    if (found[0]) return found[0].id;
    const value = await this.json<{ id?: string }>(`${API}/files?fields=id`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `${title.replace(/[\\/]/g, "-").slice(0, 80) || "Projeto"} [${projectId.slice(0, 8)}].lumeo`, mimeType: FOLDER, parents: [folders.privateProjects], appProperties: { lumeoRole: "project", lumeoProjectId: projectId } }) });
    if (!value.id) throw new DriveWorkspaceError("DRIVE_FAILED");
    return value.id;
  }

  /** Every file matching a query, page by page (Drive pages at most 100 here). */
  public async list(query: string): Promise<DriveListedFile[]> {
    const out: DriveListedFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ q: `${query} and trashed=false`, fields: "nextPageToken,files(id,name,version,parents,appProperties)", spaces: "drive", pageSize: "100", ...(pageToken ? { pageToken } : {}) });
      const page = await this.json<{ nextPageToken?: string; files?: { id: string; name: string; version?: string; parents?: string[]; appProperties?: Record<string, string> }[] }>(`${API}/files?${params}`);
      for (const file of page.files ?? []) out.push({ id: file.id, name: file.name, version: file.version ?? null, parent: file.parents?.[0] ?? null, appProperties: file.appProperties ?? {} });
      pageToken = page.nextPageToken;
    } while (pageToken && out.length < 10_000);
    return out;
  }

  /** The projects kept in "Projetos privados": each one's data file, its version and its folder. */
  public async projects(): Promise<RemoteProject[]> {
    const data = await this.list(`appProperties has { key='lumeoRole' and value='projectData' }`);
    return data.filter(file => file.appProperties.lumeoProjectId).map(file => ({ projectId: file.appProperties.lumeoProjectId!, dataFileId: file.id,
      folderId: file.parent, version: file.version, updatedAt: file.appProperties.lumeoUpdatedAt ?? "" }));
  }

  /** A file's bytes (this app's own files: drive.file). */
  public async read(fileId: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.request(`${API}/files/${encodeURIComponent(fileId)}?alt=media`)).arrayBuffer());
  }

  /** A file in a folder carrying an appProperties label (the project's data file, an image by its hash). */
  public async findIn(parent: string, key: string, value: string): Promise<string | null> {
    return (await this.find(`appProperties has { key='${key}' and value='${value.replace(/'/g, "")}' } and '${parent}' in parents`))[0]?.id ?? null;
  }

  /** To Drive's trash (the author can still restore it there for 30 days). */
  public async trash(fileId: string): Promise<void> {
    await this.request(`${API}/files/${encodeURIComponent(fileId)}?fields=id`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ trashed: true }) });
  }

  /** What Drive says about a file now: what the moderation compares with what it approved. */
  public async metadata(id: string): Promise<{ md5: string | null; version: string | null; size: number; sha: string | null }> {
    const value = await this.json<{ md5Checksum?: string; version?: string; size?: string; appProperties?: Record<string, string> }>(
      `${API}/files/${encodeURIComponent(id)}?fields=md5Checksum,version,size,appProperties`);
    return { md5: value.md5Checksum ?? null, version: value.version ?? null, size: Number(value.size ?? 0), sha: value.appProperties?.lumeoSha256 ?? null };
  }

  /** A resumable upload (any size the phone holds); `replace`: new content for that same file. */
  private async upload(name: string, mimeType: string, bytes: Uint8Array, target: { parent: string; appProperties: Record<string, string>; replace?: string }): Promise<string> {
    const metadata = target.replace ? { name, appProperties: target.appProperties } : { name, mimeType, parents: [target.parent], appProperties: target.appProperties };
    const url = target.replace ? `${UPLOAD}/files/${encodeURIComponent(target.replace)}?uploadType=resumable&fields=id` : `${UPLOAD}/files?uploadType=resumable&fields=id`;
    const start = await this.request(url, { method: target.replace ? "PATCH" : "POST",
      headers: { "content-type": "application/json; charset=UTF-8", "x-upload-content-type": mimeType, "x-upload-content-length": String(bytes.length) }, body: JSON.stringify(metadata) });
    const session = start.headers.get("location");
    if (!session) throw new DriveWorkspaceError("DRIVE_FAILED");
    const sent = await this.request(session, { method: "PUT", headers: { "content-type": mimeType }, body: bytes as BodyInit });
    const value = await sent.json() as { id?: string };
    if (!value.id) throw new DriveWorkspaceError("DRIVE_FAILED");
    return value.id;
  }

  /** "Anyone with the link: reader" (view and download, not listed in search): the publication folders and what is published in them. */
  private async share(id: string): Promise<void> {
    await this.request(`${API}/files/${encodeURIComponent(id)}/permissions?fields=id`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "reader", type: "anyone", allowFileDiscovery: false }) });
  }
}
