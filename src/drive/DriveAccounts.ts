import { GoogleIdentityServices, type GoogleTokenReply } from "../services/GoogleIdentityServices";
import { NativeGoogleDriveAuthorization } from "../services/NativeGoogleDriveAuthorization";
import type { StorageAdapter } from "../services/StorageService";

/** Only the files this app creates (or the author picks): Google's narrowest Drive permission. */
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/** A Google Drive account connected to the author's profile. It is NOT the Lumeo sign-in. */
export interface DriveConnection {
  readonly id: string;
  /** Shown to the person (Drive's about.user.emailAddress). */
  readonly email: string;
  /** Drive's stable id for the account (about.user.permissionId). */
  readonly permissionId: string;
  readonly feedRootId: string | null;
  readonly isDefault: boolean;
  readonly status: "ok" | "reauthorize" | "full";
  readonly quota: { limit: number | null; usage: number; checkedAt: string } | null;
}

/** Asks Google for a drive.file token: for a given account, or with the account picker. */
export interface DriveTokenSource {
  token(account: string | null, options?: { choose?: boolean; refresh?: string }): Promise<string>;
  revoke(account: string): Promise<void>;
}

export class DriveAuthorizationError extends Error {
  public constructor(public readonly code: "DRIVE_DENIED" | "DRIVE_NOT_AVAILABLE") { super(code); this.name = "DriveAuthorizationError"; }
}

/** Android: Google Play services (GoogleDriveAuthorizationPlugin), the token never leaves the device. */
export class NativeDriveTokenSource implements DriveTokenSource {
  public async token(account: string | null, options: { choose?: boolean; refresh?: string } = {}): Promise<string> {
    if (options.refresh) await NativeGoogleDriveAuthorization.clearToken(options.refresh).catch(() => undefined);
    try { return await NativeGoogleDriveAuthorization.accessToken(DRIVE_FILE_SCOPE, account ? { account } : options.choose ? { chooseAccount: true } : {}); }
    catch { throw new DriveAuthorizationError("DRIVE_DENIED"); }
  }
  public revoke(account: string): Promise<void> { return NativeGoogleDriveAuthorization.revoke(account, DRIVE_FILE_SCOPE); }
}

/** The browser: Google Identity Services' token client, with the account as a hint (no refresh tokens). */
export class WebDriveTokenSource implements DriveTokenSource {
  private readonly tokens = new Map<string, { value: string; expiresAt: number }>();
  public constructor(private readonly clientId: string = (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? "") {}

  public async token(account: string | null, options: { choose?: boolean; refresh?: string } = {}): Promise<string> {
    const cached = account ? this.tokens.get(account) : undefined;
    if (cached && !options.refresh && !options.choose && cached.expiresAt > Date.now() + 60_000) return cached.value;
    if (!this.clientId.trim()) throw new DriveAuthorizationError("DRIVE_NOT_AVAILABLE");
    const services = await GoogleIdentityServices.load().catch(() => { throw new DriveAuthorizationError("DRIVE_NOT_AVAILABLE"); });
    const reply = await new Promise<GoogleTokenReply>(resolve => {
      const config = { client_id: this.clientId, scope: DRIVE_FILE_SCOPE, ...(account ? { hint: account } : {}),
        callback: (value: GoogleTokenReply) => resolve(value), error_callback: () => resolve({ error: "popup_closed" }) };
      const client = services.accounts.oauth2.initTokenClient(config);
      (client.requestAccessToken as (value: { prompt: string }) => void)({ prompt: options.choose || !account ? "select_account" : "" });
    });
    if (!reply.access_token) throw new DriveAuthorizationError("DRIVE_DENIED");
    if (account) this.tokens.set(account, { value: reply.access_token, expiresAt: Date.now() + (reply.expires_in ?? 3000) * 1000 });
    return reply.access_token;
  }

  public async revoke(account: string): Promise<void> {
    const cached = this.tokens.get(account); this.tokens.delete(account);
    const api = (window as unknown as { google?: { accounts?: { oauth2?: { revoke?: (token: string, done: () => void) => void } } } }).google?.accounts?.oauth2;
    if (cached && api?.revoke) await new Promise<void>(resolve => api.revoke!(cached.value, resolve));
  }
}

/** The connected Drive accounts of one Lumeo account, kept on this device (lumeo:<account>:drive). */
export class DriveConnectionStore {
  private static readonly KEY = "connections";
  public constructor(private readonly storage: StorageAdapter) {}

  public async all(): Promise<DriveConnection[]> {
    const list = await this.storage.load<DriveConnection[]>(DriveConnectionStore.KEY);
    return Array.isArray(list) ? list.filter(item => item && typeof item.permissionId === "string") : [];
  }

  public async default(): Promise<DriveConnection | null> {
    const list = await this.all();
    return list.find(item => item.isDefault) ?? list[0] ?? null;
  }

  /** Adds or updates (same Drive account = same permissionId); the first one becomes the default. */
  public async save(connection: Omit<DriveConnection, "isDefault"> & { isDefault?: boolean }): Promise<DriveConnection> {
    const list = await this.all(), existing = list.find(item => item.permissionId === connection.permissionId);
    const saved: DriveConnection = { ...connection, id: existing?.id ?? connection.id, isDefault: connection.isDefault ?? existing?.isDefault ?? list.length === 0 };
    const rest = list.filter(item => item.permissionId !== connection.permissionId).map(item => saved.isDefault ? { ...item, isDefault: false } : item);
    await this.storage.save(DriveConnectionStore.KEY, [...rest, saved]);
    return saved;
  }

  public async makeDefault(id: string): Promise<void> {
    const list = await this.all();
    await this.storage.save(DriveConnectionStore.KEY, list.map(item => ({ ...item, isDefault: item.id === id })));
  }

  public async remove(id: string): Promise<void> {
    const list = (await this.all()).filter(item => item.id !== id);
    if (list.length && !list.some(item => item.isDefault)) list[0] = { ...list[0]!, isDefault: true };
    await this.storage.save(DriveConnectionStore.KEY, list);
  }
}
