import type { FirebaseAccountState, FirebaseAccountUser } from "./FirebaseAccount";

/** The public Firebase web configuration (identifiers, not secrets), from the build's environment. */
export interface WebFirebaseConfig { apiKey: string; authDomain: string; projectId: string; appId: string }

/** The few Firebase Auth calls the Lumeo uses, so tests can stand in for the SDK. */
export interface FirebaseAuthSdk {
  ready(): Promise<void>;
  currentUser(): FirebaseAccountUser | null;
  signInWithGoogle(): Promise<FirebaseAccountUser>;
  signOut(): Promise<void>;
  idToken(fresh: boolean): Promise<string | null>;
}

/** Turned on per build: VITE_LUMEO_WEB_ACCOUNT=firebase plus the four public Firebase values. */
export function webFirebaseConfig(env: Record<string, unknown> = (import.meta.env ?? {}) as Record<string, unknown>): WebFirebaseConfig | null {
  if (env.VITE_LUMEO_WEB_ACCOUNT !== "firebase") return null;
  const value = (key: string): string => typeof env[key] === "string" ? (env[key] as string).trim() : "";
  const config = { apiKey: value("VITE_FIREBASE_API_KEY"), authDomain: value("VITE_FIREBASE_AUTH_DOMAIN"), projectId: value("VITE_FIREBASE_PROJECT_ID"), appId: value("VITE_FIREBASE_APP_ID") };
  return config.apiKey && config.authDomain && config.projectId && config.appId ? config : null;
}

/**
 * The Lumeo account in a browser: Firebase Authentication with Google, the same project and so
 * the same UID as the Android app. The SDK (only @firebase/app and @firebase/auth) is loaded the
 * first time it is needed, never in the Android build's path. Without the build flag the site
 * keeps its previous sign-in untouched.
 */
export class WebFirebaseAccount {
  private static sdk: Promise<FirebaseAuthSdk> | null = null;
  /** Tests (and the layout checks) put a stand-in here. */
  public static loader: (config: WebFirebaseConfig) => Promise<FirebaseAuthSdk> = loadFirebase;
  public static config: () => WebFirebaseConfig | null = () => webFirebaseConfig();

  public static get enabled(): boolean { return typeof window !== "undefined" && WebFirebaseAccount.config() !== null; }

  private static auth(): Promise<FirebaseAuthSdk> {
    const config = WebFirebaseAccount.config();
    if (!config) return Promise.reject(Object.assign(new Error("NOT_CONFIGURED"), { code: "NOT_CONFIGURED" }));
    WebFirebaseAccount.sdk ??= WebFirebaseAccount.loader(config).then(async auth => { await auth.ready(); return auth; })
      .catch(error => { WebFirebaseAccount.sdk = null; throw error; });
    return WebFirebaseAccount.sdk;
  }

  public static async current(): Promise<FirebaseAccountState> {
    if (!WebFirebaseAccount.enabled) return { configured: false };
    const auth = await WebFirebaseAccount.auth();
    const user = auth.currentUser();
    return user ? { configured: true, user } : { configured: true };
  }

  public static async signInWithGoogle(): Promise<FirebaseAccountUser> { return (await WebFirebaseAccount.auth()).signInWithGoogle(); }

  public static async signOut(): Promise<void> { await (await WebFirebaseAccount.auth()).signOut(); }

  /** The account's Firebase ID token for Lumeo's server (LumeoServerHttp); null when signed out. */
  public static async idToken(fresh = false): Promise<string | null> { return (await WebFirebaseAccount.auth()).idToken(fresh); }

  /** Tests only: forget the loaded SDK. */
  public static reset(): void { WebFirebaseAccount.sdk = null; }
}

/** Errors as the Android plugin names them, so AccountGateView shows the same messages. */
function accountError(error: unknown): Error {
  const code = String((error as { code?: unknown })?.code ?? "");
  const mapped = code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request" || code === "auth/user-cancelled" ? "CANCELLED"
    : code === "auth/network-request-failed" ? "GOOGLE_FAILED" : code === "auth/operation-not-allowed" || code === "auth/unauthorized-domain" ? "NOT_CONFIGURED" : "FIREBASE_FAILED";
  return Object.assign(new Error(mapped), { code: mapped });
}

/** The real SDK, loaded on demand (its own chunk). */
async function loadFirebase(config: WebFirebaseConfig): Promise<FirebaseAuthSdk> {
  const [{ initializeApp, getApps }, authModule] = await Promise.all([import("@firebase/app"), import("@firebase/auth")]);
  const { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, setPersistence, browserLocalPersistence } = authModule;
  const app = getApps().find(item => item.name === "lumeo") ?? initializeApp(config, "lumeo");
  const auth = getAuth(app);
  await setPersistence(auth, browserLocalPersistence);
  const user = (value: { uid: string; email: string | null; displayName: string | null; photoURL: string | null } | null): FirebaseAccountUser | null =>
    value ? { uid: value.uid, email: value.email, displayName: value.displayName, photoUrl: value.photoURL } : null;
  return {
    ready: () => auth.authStateReady(),
    currentUser: () => user(auth.currentUser),
    signInWithGoogle: async () => {
      const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: "select_account" });
      try { const result = await signInWithPopup(auth, provider); return user(result.user) as FirebaseAccountUser; }
      catch (error) {
        // A blocked popup (some phones, in-app browsers): the same sign-in by redirect; the page comes back signed in.
        if (String((error as { code?: unknown })?.code) === "auth/popup-blocked") { await signInWithRedirect(auth, provider); return new Promise<FirebaseAccountUser>(() => undefined); }
        throw accountError(error);
      }
    },
    signOut: () => signOut(auth),
    idToken: async fresh => auth.currentUser ? auth.currentUser.getIdToken(fresh) : null,
  };
}
