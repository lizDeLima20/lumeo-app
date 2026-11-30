import { DriveWorkspaceError } from "../../drive/AuthorDriveWorkspace";
import { DriveAuthorizationError } from "../../drive/DriveAccounts";
import type { DriveConnectionService } from "../../drive/DriveConnectionService";
import type { StudioDriveSync, StudioSyncReport } from "./StudioDriveSync";

export type StudioCloudError = "DENIED" | "REAUTHORIZE" | "FULL" | "BUSY" | "FAILED";
export class StudioCloudFailure extends Error {
  public constructor(public readonly code: StudioCloudError) { super(code); this.name = "StudioCloudFailure"; }
}

/**
 * The Studio hub's link to "Projetos privados": the project sync with the author's default Drive
 * account (the same accounts as the Community, separate from the Lumeo sign-in). Automatic only
 * when an account is already connected; the account picker only opens when the author asks.
 */
export class StudioCloud {
  public constructor(private readonly drive: StudioDriveSync, private readonly connections: DriveConnectionService) {}

  /** The Drive account the projects go to, or null when none is connected yet. */
  public async account(): Promise<string | null> {
    return (await this.connections.defaultWorkspace().catch(() => null))?.connection.email ?? null;
  }

  /** `connect`: open Google's account picker when no account is connected (the author tapped the button). */
  public async sync(connect: boolean): Promise<(StudioSyncReport & { account: string }) | null> {
    try {
      let target = await this.connections.defaultWorkspace();
      if (!target) {
        if (!connect) return null;
        const connection = await this.connections.connect();
        target = { connection, workspace: this.connections.workspace(connection) };
      }
      const report = await this.drive.sync(target.workspace, target.connection.email);
      void this.connections.refresh(target.connection).catch(() => undefined);
      return { ...report, account: target.connection.email };
    } catch (error) { throw StudioCloud.failure(error); }
  }

  public static failure(error: unknown): StudioCloudFailure {
    if (error instanceof StudioCloudFailure) return error;
    if (error instanceof DriveAuthorizationError) return new StudioCloudFailure("DENIED");
    if (error instanceof DriveWorkspaceError) {
      const map: Partial<Record<DriveWorkspaceError["code"], StudioCloudError>> = { DRIVE_DENIED: "DENIED", DRIVE_REAUTHORIZE: "REAUTHORIZE", DRIVE_FULL: "FULL", DRIVE_RATE_LIMITED: "BUSY" };
      return new StudioCloudFailure(map[error.code] ?? "FAILED");
    }
    return new StudioCloudFailure("FAILED");
  }
}
