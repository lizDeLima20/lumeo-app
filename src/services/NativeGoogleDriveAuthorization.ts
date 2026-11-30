import { Capacitor, registerPlugin } from "@capacitor/core";

interface NativeGoogleDriveAuthorizationPlugin {
  authorize(options: { scope: string; account?: string; chooseAccount?: boolean }): Promise<{ accessToken: string }>;
  revoke(options: { account: string; scope: string }): Promise<void>;
  clearToken(options: { token: string }): Promise<void>;
}

const nativeAuthorization = registerPlugin<NativeGoogleDriveAuthorizationPlugin>("GoogleDriveAuthorization");

/** Google Identity Services on Android, which owns the account/consent UI. */
export class NativeGoogleDriveAuthorization {
  public static get available(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  }

  /** Without `options` the request is the one it always was. `account`: that Google account;
   *  `chooseAccount`: Google's account picker (to connect another Drive). */
  public static async accessToken(scope: string, options: { account?: string; chooseAccount?: boolean } = {}): Promise<string> {
    const result = await nativeAuthorization.authorize({ scope, ...(options.account ? { account: options.account } : {}), ...(options.chooseAccount ? { chooseAccount: true } : {}) });
    if (!result.accessToken?.trim()) throw new Error("GOOGLE_OAUTH_ACCESS_DENIED");
    return result.accessToken;
  }

  /** "Desconectar": this app's access to that account's Drive is revoked at Google. */
  public static revoke(account: string, scope: string): Promise<void> { return nativeAuthorization.revoke({ account, scope }); }

  /** A token the Drive API refused is dropped, so the next request gets a fresh one. */
  public static clearToken(token: string): Promise<void> { return nativeAuthorization.clearToken({ token }); }
}
