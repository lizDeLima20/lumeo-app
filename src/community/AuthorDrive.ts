import { NativeGoogleDriveAuthorization } from "../services/NativeGoogleDriveAuthorization";
import { GoogleDriveUrlParser } from "../importers/GoogleDriveUrlParser";

/**
 * Only files this app creates in the author's Drive: Google's narrowest Drive permission. The
 * Lumeo never sees the rest of the author's Drive with it, and it is asked only when the author
 * chooses "Exportar para o meu Google Drive".
 */
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export interface DriveUpload { readonly fileId: string; readonly viewUrl: string }

export type AuthorDriveError = "DRIVE_NOT_AVAILABLE" | "DRIVE_DENIED" | "DRIVE_UPLOAD_FAILED" | "DRIVE_SHARE_FAILED" | "INVALID_DRIVE_LINK";
export class AuthorDriveFailure extends Error {
  public constructor(public readonly code: AuthorDriveError) { super(code); this.name = "AuthorDriveFailure"; }
}

/** A Drive link the author pasted, checked: a file or folder of drive.google.com/docs.google.com. */
export function parseWorkLink(value: string): { kind: "file" | "folder"; id: string; url: string } {
  const parsed = new GoogleDriveUrlParser().parse(value);
  if (parsed.kind === "file") return { kind: "file", id: parsed.fileId, url: `https://drive.google.com/file/d/${parsed.fileId}/view` };
  if (parsed.kind === "folder") return { kind: "folder", id: parsed.folderId, url: `https://drive.google.com/drive/folders/${parsed.folderId}` };
  throw new AuthorDriveFailure("INVALID_DRIVE_LINK");
}

/** The address of a small public preview of a Drive image (covers and author photos). */
export function driveImageUrl(fileId: string, width = 800): string {
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${width}`;
}

/**
 * The works stay in the author's own Google Drive, never on Lumeo's servers: this sends an
 * exported file (or a cover) there, in a "Lumeo" folder, and makes it readable by whoever has the
 * link, so readers can open it. Each step happens only after the author confirmed it.
 */
export class AuthorDrive {
  private static readonly FOLDER = "Lumeo";

  public constructor(private readonly token: () => Promise<string> = () => NativeGoogleDriveAuthorization.accessToken(DRIVE_FILE_SCOPE),
    private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}

  public static get available(): boolean { return NativeGoogleDriveAuthorization.available; }

  /** Uploads `bytes` into the author's "Lumeo" folder and shares it as "anyone with the link can view". */
  public async publish(name: string, mimeType: string, bytes: Uint8Array): Promise<DriveUpload> {
    let token: string;
    try { token = await this.token(); } catch { throw new AuthorDriveFailure("DRIVE_DENIED"); }
    const folder = await this.folder(token);
    const fileId = await this.upload(token, name, mimeType, bytes, folder);
    const shared = await this.fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ role: "reader", type: "anyone" }) });
    if (!shared.ok) throw new AuthorDriveFailure("DRIVE_SHARE_FAILED");
    return { fileId, viewUrl: `https://drive.google.com/file/d/${fileId}/view` };
  }

  /** The app's folder in the author's Drive (created once; drive.file sees only what the app made). */
  private async folder(token: string): Promise<string> {
    const query = encodeURIComponent(`name='${AuthorDrive.FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const found = await this.fetcher(`https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id)&spaces=drive`, { headers: { authorization: `Bearer ${token}` } });
    if (found.ok) { const id = ((await found.json()) as { files?: { id?: string }[] }).files?.[0]?.id; if (id) return id; }
    const created = await this.fetcher("https://www.googleapis.com/drive/v3/files?fields=id", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: AuthorDrive.FOLDER, mimeType: "application/vnd.google-apps.folder" }) });
    const id = created.ok ? ((await created.json()) as { id?: string }).id : undefined;
    if (!id) throw new AuthorDriveFailure("DRIVE_UPLOAD_FAILED");
    return id;
  }

  /** A resumable upload: one request for the metadata, one with the bytes (any size the phone can hold). */
  private async upload(token: string, name: string, mimeType: string, bytes: Uint8Array, parent: string): Promise<string> {
    const start = await this.fetcher("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8", "x-upload-content-type": mimeType, "x-upload-content-length": String(bytes.length) },
      body: JSON.stringify({ name, mimeType, parents: [parent] }) });
    const session = start.ok ? start.headers.get("location") : null;
    if (!session) throw new AuthorDriveFailure("DRIVE_UPLOAD_FAILED");
    const sent = await this.fetcher(session, { method: "PUT", headers: { "content-type": mimeType }, body: bytes as BodyInit });
    const id = sent.ok ? ((await sent.json()) as { id?: string }).id : undefined;
    if (!id) throw new AuthorDriveFailure("DRIVE_UPLOAD_FAILED");
    return id;
  }
}
