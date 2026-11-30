import { registerPlugin, type Plugin } from "@capacitor/core";
import type { FirebaseAccountUser } from "./FirebaseAccount";

interface PlayReviewPlugin extends Plugin { setActive(options: { active: boolean }): Promise<void>; }
const NativePlayReview = registerPlugin<PlayReviewPlugin>("PlayReview");

const SESSION_KEY = "lumeo.playReview.session";
const EMAIL = "teste123@gmail.com", PASSWORD = "123456";
const USER: FirebaseAccountUser = { uid: "play-review", email: EMAIL, displayName: null, photoUrl: null };

/**
 * Temporary access for Google Play's reviewers, who may not use a Google account. A session on this
 * device only: nothing is sent anywhere, no Firebase account exists behind it, and it has its own
 * empty library ("play-review" can't be a Firebase UID), so no real account's data is reachable. The
 * server still sees nobody: no Premium, no purchases.
 *
 * Off in production: the screen offers only Google sign-in, these credentials open nothing, and a
 * session started by an earlier version is not resumed (that device goes back to the sign-in screen).
 */
export class PlayReviewAccess {
  public static readonly enabled = false;

  public static get active(): boolean {
    try { return this.enabled && localStorage.getItem(SESSION_KEY) === "1"; } catch { return false; }
  }

  public static matches(email: string, password: string): boolean {
    return this.enabled && email.trim().toLowerCase() === EMAIL && password === PASSWORD;
  }

  /** The account when the credentials are right; null when they are not. */
  public static async signIn(email: string, password: string): Promise<FirebaseAccountUser | null> {
    if (!this.matches(email, password)) return null;
    await NativePlayReview.setActive({ active: true });
    localStorage.setItem(SESSION_KEY, "1");
    return USER;
  }

  /** The session survives closing the app; the native side forgets it, so it is told again. */
  public static async resume(): Promise<FirebaseAccountUser> {
    await NativePlayReview.setActive({ active: true }).catch(() => undefined);
    return USER;
  }

  public static async end(): Promise<void> {
    await NativePlayReview.setActive({ active: false }).catch(() => undefined);
    localStorage.removeItem(SESSION_KEY);
  }
}
