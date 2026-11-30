import { Capacitor, registerPlugin, type Plugin } from "@capacitor/core";
import { WebFirebaseAccount } from "./WebFirebaseAccount";

export interface FirebaseAccountUser { uid: string; email: string | null; displayName: string | null; photoUrl: string | null; }
export interface FirebaseAccountState { configured: boolean; user?: FirebaseAccountUser; deletionPending?: boolean; }

interface FirebaseAccountPlugin extends Plugin {
  current(): Promise<FirebaseAccountState>;
  signInWithGoogle(): Promise<FirebaseAccountState>;
  signOut(): Promise<FirebaseAccountState>;
  closeApp(): Promise<void>;
}

const NativeFirebaseAccount = registerPlugin<FirebaseAccountPlugin>("FirebaseAccount");

/** Error codes the native side answers with; anything else is a generic failure. */
export type FirebaseAccountErrorCode = "NOT_CONFIGURED" | "NO_WEB_CLIENT" | "CANCELLED" | "NO_ACCOUNT" | "GOOGLE_FAILED" | "FIREBASE_FAILED" | "UNKNOWN";

export class FirebaseAccountError extends Error {
  public constructor(public readonly code: FirebaseAccountErrorCode, message: string) { super(message); }
}

/**
 * The Lumeo account: Firebase Authentication signed in with Google, the same project and UID on
 * every platform. On Android the native plugin keeps the session (a signed-in reader opens straight
 * to the library, even offline). In a browser, WebFirebaseAccount does it, only in a build with
 * VITE_LUMEO_WEB_ACCOUNT=firebase; any other web build keeps its previous sign-in unchanged.
 */
export class FirebaseAccount {
  /** The Android app. */
  public static get native(): boolean {
    return typeof window !== "undefined" && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("FirebaseAccount");
  }

  /** The Lumeo Web with the unified sign-in. */
  public static get web(): boolean { return !FirebaseAccount.native && WebFirebaseAccount.enabled; }

  public static get required(): boolean { return FirebaseAccount.native || FirebaseAccount.web; }

  public static async current(): Promise<FirebaseAccountState> {
    return FirebaseAccount.native ? NativeFirebaseAccount.current() : WebFirebaseAccount.current();
  }

  /** Google's account picker, then Firebase. The first sign-in with an account creates it. */
  public static async signInWithGoogle(): Promise<FirebaseAccountUser> {
    try {
      if (!FirebaseAccount.native) return await WebFirebaseAccount.signInWithGoogle();
      const state = await NativeFirebaseAccount.signInWithGoogle();
      if (!state.user) throw new FirebaseAccountError("FIREBASE_FAILED", "O Firebase não devolveu a conta.");
      return state.user;
    } catch (error) {
      if (error instanceof FirebaseAccountError) throw error;
      const code = (error as { code?: string }).code;
      const known: FirebaseAccountErrorCode[] = ["NOT_CONFIGURED", "NO_WEB_CLIENT", "CANCELLED", "NO_ACCOUNT", "GOOGLE_FAILED", "FIREBASE_FAILED"];
      throw new FirebaseAccountError(known.includes(code as FirebaseAccountErrorCode) ? code as FirebaseAccountErrorCode : "UNKNOWN",
        error instanceof Error && error.message ? error.message : "Não foi possível entrar com o Google.");
    }
  }

  public static async signOut(): Promise<void> {
    if (FirebaseAccount.native) await NativeFirebaseAccount.signOut(); else await WebFirebaseAccount.signOut();
  }

  /** Closes the Android app (after signing out): opening it again asks for a new sign-in. In a
   *  browser there is no app to close: the call fails and App reloads at the sign-in instead. */
  public static async closeApp(): Promise<void> {
    await NativeFirebaseAccount.closeApp();
  }

  /** The Firebase ID token for Lumeo's server, on the web only: on Android it never leaves the
   *  native side (LumeoServer.java adds it to each request). */
  public static async webIdToken(fresh = false): Promise<string | null> {
    return FirebaseAccount.web ? WebFirebaseAccount.idToken(fresh) : null;
  }
}
