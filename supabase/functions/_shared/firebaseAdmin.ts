import type { GoogleAccessToken } from "./googleServiceAccount.ts";

export const IDENTITY_TOOLKIT_SCOPE = "https://www.googleapis.com/auth/identitytoolkit";
const IDENTITY_TOOLKIT = "https://identitytoolkit.googleapis.com/v1/projects";

export interface AdminUser { uid: string; email: string | null; emailVerified: boolean; disabled: boolean; /** Seconds: tokens from sign-ins before this were revoked. */ validSince: number | null }

/**
 * The two Firebase Authentication administrator actions account deletion needs, through the
 * Identity Toolkit REST API (what the Admin SDK calls) with a service account that has only the
 * "Firebase Authentication Admin" role. Works on Firebase's free plan: no Cloud Functions involved.
 */
export interface FirebaseAdmin {
  lookup(uid: string): Promise<AdminUser | null>;
  deleteUser(uid: string): Promise<void>;
}

export class HttpFirebaseAdmin implements FirebaseAdmin {
  public constructor(private readonly projectId: string, private readonly token: GoogleAccessToken | null, private readonly fetcher: typeof fetch = fetch) {}

  public async lookup(uid: string): Promise<AdminUser | null> {
    const body = await this.call<{ users?: Array<{ localId: string; email?: string; emailVerified?: boolean; disabled?: boolean; validSince?: string }> }>("accounts:lookup", { localId: [uid] });
    const user = body.users?.find(item => item.localId === uid);
    if (!user) return null;
    const validSince = Number(user.validSince);
    return { uid: user.localId, email: user.email ?? null, emailVerified: user.emailVerified === true, disabled: user.disabled === true, validSince: Number.isFinite(validSince) && validSince > 0 ? validSince : null };
  }

  /** Deleting a user that no longer exists is not an error: a retried deletion ends the same way. */
  public async deleteUser(uid: string): Promise<void> {
    try { await this.call("accounts:delete", { localId: uid }); }
    catch (error) { if (!(error instanceof Error && error.message.includes("USER_NOT_FOUND"))) throw error; }
  }

  private async call<T = unknown>(action: string, payload: unknown): Promise<T> {
    if (!this.token) throw new Error("FIREBASE_ADMIN_NOT_CONFIGURED");
    const response = await this.fetcher(`${IDENTITY_TOOLKIT}/${encodeURIComponent(this.projectId)}/${action}`, {
      method: "POST", headers: { authorization: `Bearer ${await this.token.get()}`, "content-type": "application/json" }, body: JSON.stringify(payload),
    });
    const text = await response.text();
    if (!response.ok) {
      let reason = String(response.status);
      try { reason = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? reason; } catch { /* status only */ }
      throw new Error(`FIREBASE_ADMIN_${reason}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }
}
