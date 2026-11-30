import { NativeGoogleDriveAuthorization } from "../services/NativeGoogleDriveAuthorization";
import { GoogleDriveUrlParser } from "../importers/GoogleDriveUrlParser";
import { DriveWorkspaceError, type FeedFolder } from "../drive/AuthorDriveWorkspace";
import type { DriveConnectionService } from "../drive/DriveConnectionService";
import { DriveAuthorizationError } from "../drive/DriveAccounts";

export { DRIVE_FILE_SCOPE } from "../drive/DriveAccounts";

export interface DriveUpload { readonly fileId: string; readonly viewUrl: string; readonly md5: string | null; readonly version: string | null }

export type AuthorDriveError = "DRIVE_NOT_AVAILABLE" | "DRIVE_DENIED" | "DRIVE_REAUTHORIZE" | "DRIVE_FULL" | "DRIVE_RATE_LIMITED" | "DRIVE_UPLOAD_FAILED" | "DRIVE_SHARE_FAILED" | "INVALID_DRIVE_LINK";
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

/** Where a published file goes in "Lumeo — Meu Feed", and what it is. */
export interface Placement { readonly folder: FeedFolder; readonly role: "workFile" | "workCover" | "authorPhoto"; readonly replaceFileId?: string }

/**
 * Works, covers and the author's photo go to the author's own Google Drive ("Lumeo — Meu Feed",
 * default connected account; the first time, Google's account picker connects one), shared as
 * "anyone with the link: reader". Nothing goes to Lumeo's servers. Each step only after the author
 * asked for it. Republishing replaces the same file, so the link never changes.
 */
export class AuthorDrive {
  public constructor(public readonly connections: DriveConnectionService) {}

  /** Android always; a browser when the Lumeo Web has its Google OAuth client configured. */
  public static get available(): boolean {
    return NativeGoogleDriveAuthorization.available || Boolean((import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim());
  }

  public async publish(name: string, mimeType: string, bytes: Uint8Array, placement: Placement): Promise<DriveUpload> {
    try {
      let target = await this.connections.defaultWorkspace();
      if (!target) { const connection = await this.connections.connect(); target = { connection, workspace: this.connections.workspace(connection) }; }
      const options = { visibility: "public" as const, folder: placement.folder, labels: { lumeoRole: placement.role } };
      let file;
      try { file = await target.workspace.publish(name, mimeType, bytes, { ...options, ...(placement.replaceFileId ? { replaceFileId: placement.replaceFileId } : {}) }); }
      catch (error) {
        // A pasted link (not created by the Lumeo: drive.file cannot touch it) is not replaced: a new file is sent.
        if (!placement.replaceFileId || !(error instanceof DriveWorkspaceError) || (error.code !== "DRIVE_NOT_FOUND" && error.code !== "DRIVE_DENIED")) throw error;
        file = await target.workspace.publish(name, mimeType, bytes, options);
      }
      const used = target.connection;
      void this.connections.refresh(used).catch(() => undefined);
      return { fileId: file.id, viewUrl: file.viewUrl, md5: file.md5, version: file.version };
    } catch (error) { throw AuthorDrive.failure(error); }
  }

  public static failure(error: unknown): AuthorDriveFailure {
    if (error instanceof AuthorDriveFailure) return error;
    if (error instanceof DriveAuthorizationError) return new AuthorDriveFailure(error.code === "DRIVE_NOT_AVAILABLE" ? "DRIVE_NOT_AVAILABLE" : "DRIVE_DENIED");
    if (error instanceof DriveWorkspaceError) {
      const map: Partial<Record<DriveWorkspaceError["code"], AuthorDriveError>> = { DRIVE_DENIED: "DRIVE_DENIED", DRIVE_REAUTHORIZE: "DRIVE_REAUTHORIZE", DRIVE_FULL: "DRIVE_FULL", DRIVE_RATE_LIMITED: "DRIVE_RATE_LIMITED" };
      return new AuthorDriveFailure(map[error.code] ?? "DRIVE_UPLOAD_FAILED");
    }
    return new AuthorDriveFailure("DRIVE_UPLOAD_FAILED");
  }
}
