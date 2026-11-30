import { studioId } from "../studio/domain/StudioProject";
import { AuthorDriveWorkspace, DriveWorkspaceError } from "./AuthorDriveWorkspace";
import { DriveAuthorizationError, DriveConnectionStore, type DriveConnection, type DriveTokenSource } from "./DriveAccounts";

/**
 * The author's Drive accounts: connect another one (Google's account picker), see the space each
 * has, choose where new work goes, reconnect, disconnect. The Lumeo sign-in is never touched: these
 * are separate Google authorizations, with drive.file only.
 */
export class DriveConnectionService {
  private readonly workspaces = new Map<string, AuthorDriveWorkspace>();

  public constructor(private readonly store: DriveConnectionStore, private readonly tokens: DriveTokenSource,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}

  public all(): Promise<DriveConnection[]> { return this.store.all(); }

  public workspace(connection: Pick<DriveConnection, "email">): AuthorDriveWorkspace {
    let value = this.workspaces.get(connection.email);
    if (!value) { value = new AuthorDriveWorkspace(this.tokens, connection.email, this.fetcher); this.workspaces.set(connection.email, value); }
    return value;
  }

  /** Google's account picker; the chosen account gets its "Lumeo — Meu Feed" and is remembered here. */
  public async connect(): Promise<DriveConnection> {
    const token = await this.tokens.token(null, { choose: true }).catch((error: unknown) => {
      throw error instanceof DriveAuthorizationError ? error : new DriveAuthorizationError("DRIVE_DENIED");
    });
    const probe = new AuthorDriveWorkspace({ token: async () => token, revoke: async () => undefined }, null, this.fetcher);
    const about = await probe.about();
    const workspace = this.workspace({ email: about.email });
    const folders = await workspace.feed();
    return this.store.save({ id: studioId(), email: about.email, permissionId: about.permissionId, feedRootId: folders.feedRoot, status: "ok",
      quota: { ...about.quota, checkedAt: new Date().toISOString() } });
  }

  /** Space and status again (after an upload, when the panel opens). Never throws: the status says what happened. */
  public async refresh(connection: DriveConnection): Promise<DriveConnection> {
    try {
      const about = await this.workspace(connection).about();
      const full = about.quota.limit !== null && about.quota.usage >= about.quota.limit;
      return await this.store.save({ ...connection, email: about.email || connection.email, status: full ? "full" : "ok", quota: { ...about.quota, checkedAt: new Date().toISOString() } });
    } catch (error) {
      const code = error instanceof DriveWorkspaceError ? error.code : "";
      return code === "DRIVE_REAUTHORIZE" || code === "DRIVE_DENIED" ? this.store.save({ ...connection, status: "reauthorize" }) : connection;
    }
  }

  /** Where new work goes: the default account (null when none is connected yet). */
  public async defaultWorkspace(): Promise<{ connection: DriveConnection; workspace: AuthorDriveWorkspace } | null> {
    const connection = await this.store.default();
    return connection ? { connection, workspace: this.workspace(connection) } : null;
  }

  public makeDefault(id: string): Promise<void> { return this.store.makeDefault(id); }

  /** Access revoked at Google (best effort) and the account forgotten here. Files in that Drive stay there. */
  public async disconnect(connection: DriveConnection): Promise<void> {
    await this.tokens.revoke(connection.email).catch(() => undefined);
    this.workspaces.delete(connection.email);
    await this.store.remove(connection.id);
  }
}
