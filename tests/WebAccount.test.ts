import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { HttpCommunityApi } from "../src/community/CommunityApi";
import { CommunityError } from "../src/community/CommunityTypes";
import { LumeoCommunity } from "../src/community/LumeoCommunity";
import { LumeoServerHttp, LumeoServerError } from "../src/platform/LumeoServerHttp";
import { FirebaseAccount } from "../src/services/FirebaseAccount";
import { WebFirebaseAccount, webFirebaseConfig, type FirebaseAuthSdk } from "../src/services/WebFirebaseAccount";

/* Lumeo Web, step 1: the same Firebase sign-in (and UID) as the Android app, behind a build flag;
 * Lumeo's server reached over HTTPS with the account's ID token; the Community on the web. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
type Call = { url: string; init: RequestInit };
const reply = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

describe("LumeoServerHttp: o servidor do Lumeo pelo navegador", () => {
  it("POST com o token Firebase, JSON e sem cookies", async () => {
    const calls: Call[] = [];
    const server = new LumeoServerHttp(async () => "token-1", "https://exemplo.supabase.co/functions/v1",
      (async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply(200, { ok: true }); }) as unknown as typeof fetch);
    assert.deepEqual(await server.call("/premium/entitlement", { a: 1 }), { ok: true });
    assert.equal(calls[0]?.url, "https://exemplo.supabase.co/functions/v1/premium/entitlement");
    assert.equal((calls[0]?.init.headers as Record<string, string>).authorization, "Bearer token-1");
    assert.equal(calls[0]?.init.credentials, "omit");
  });

  it("token vencido: renova uma vez e repete; erros com os mesmos nomes do Android", async () => {
    const tokens: boolean[] = [];
    const answers = [reply(401, { error: { status: "UNAUTHENTICATED", message: "EXPIRED" } }), reply(200, { done: 1 })];
    const server = new LumeoServerHttp(async fresh => { tokens.push(fresh); return "t"; }, "https://x", (async () => answers.shift()!) as unknown as typeof fetch);
    assert.deepEqual(await server.call("/me"), { done: 1 });
    assert.deepEqual(tokens, [false, true]);
    const failing = (response: Response) => new LumeoServerHttp(async () => "t", "https://x", (async () => response) as unknown as typeof fetch).call("/x").catch((error: LumeoServerError) => error.code);
    assert.equal(await failing(reply(404, "<html>not found</html>")), "NOT_FOUND");
    assert.equal(await failing(reply(429, {})), "RESOURCE_EXHAUSTED");
    assert.equal(await failing(reply(412, { error: { status: "FAILED_PRECONDITION", message: "PROFILE_REQUIRED" } })), "FAILED_PRECONDITION");
    const offline = new LumeoServerHttp(async () => "t", "https://x", (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch);
    assert.equal(await offline.call("/x").catch((error: LumeoServerError) => error.code), "UNAVAILABLE");
  });

  it("sem login não chama nada; caminhos estranhos são recusados", async () => {
    let called = false;
    const server = new LumeoServerHttp(async () => null, "https://x", (async () => { called = true; return reply(200, {}); }) as unknown as typeof fetch);
    assert.equal(await server.call("/me").catch((error: LumeoServerError) => error.message), "SIGN_IN_REQUIRED");
    assert.equal(await server.call("/../etc").catch((error: LumeoServerError) => error.code), "INVALID_ARGUMENT");
    assert.equal(called, false);
  });
});

describe("Firebase na web: mesmo projeto e mesmo UID, só com a chave de build", () => {
  const fake = (): FirebaseAuthSdk & { signedIn: boolean } => {
    const value = { signedIn: false, ready: async () => undefined,
      currentUser: () => value.signedIn ? { uid: "uid-1", email: "ana@example.com", displayName: "Ana", photoUrl: null } : null,
      signInWithGoogle: async () => { value.signedIn = true; return value.currentUser()!; },
      signOut: async () => { value.signedIn = false; }, idToken: async () => value.signedIn ? "id-token" : null };
    return value;
  };
  afterEach(() => { WebFirebaseAccount.reset(); WebFirebaseAccount.config = () => webFirebaseConfig(); delete (globalThis as { window?: unknown }).window; });

  it("sem VITE_LUMEO_WEB_ACCOUNT=firebase, ou com configuração incompleta, nada muda", () => {
    assert.equal(webFirebaseConfig({}), null);
    assert.equal(webFirebaseConfig({ VITE_LUMEO_WEB_ACCOUNT: "firebase", VITE_FIREBASE_API_KEY: "k" }), null);
    assert.deepEqual(webFirebaseConfig({ VITE_LUMEO_WEB_ACCOUNT: "firebase", VITE_FIREBASE_API_KEY: "k", VITE_FIREBASE_AUTH_DOMAIN: "d", VITE_FIREBASE_PROJECT_ID: "p", VITE_FIREBASE_APP_ID: "a" }),
      { apiKey: "k", authDomain: "d", projectId: "p", appId: "a" });
  });

  it("com a chave: o site usa o fluxo de conta do Android (entrar, UID, token, sair)", async () => {
    (globalThis as { window?: unknown }).window = { location: { replace: () => undefined } };
    const sdk = fake();
    WebFirebaseAccount.config = () => ({ apiKey: "k", authDomain: "d", projectId: "lumeo-leitor", appId: "a" });
    WebFirebaseAccount.loader = async () => sdk;
    assert.equal(FirebaseAccount.native, false);
    assert.equal(FirebaseAccount.web, true);
    assert.equal(FirebaseAccount.required, true);
    assert.deepEqual(await FirebaseAccount.current(), { configured: true });
    assert.equal((await FirebaseAccount.signInWithGoogle()).uid, "uid-1");
    assert.equal(await FirebaseAccount.webIdToken(), "id-token");
    await FirebaseAccount.signOut();
    assert.deepEqual(await FirebaseAccount.current(), { configured: true });
  });

  it("o SDK do Firebase é carregado sob demanda e só app+auth", () => {
    const code = read("src/services/WebFirebaseAccount.ts");
    assert.match(code, /import\("@firebase\/app"\)/);
    assert.match(code, /import\("@firebase\/auth"\)/);
    assert.doesNotMatch(code, /^import .*@firebase/m, "nenhum import estático");
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
    assert.equal(pkg.dependencies.firebase, undefined, "sem o pacote completo (traz Firestore e gRPC)");
    assert.match(pkg.dependencies["@firebase/auth"] ?? "", /^\d+\.\d+\.\d+$/, "versão fixa");
  });
});

describe("Comunidade no site", () => {
  it("as mesmas rotas, pelo HTTPS do servidor, e o 'em breve' enquanto a função não existe", async () => {
    const calls: string[] = [];
    const api = new HttpCommunityApi(new LumeoServerHttp(async () => "t", "https://x/functions/v1",
      (async (url: string) => { calls.push(url); return url.endsWith("/community/me") ? reply(200, { author: null, moderator: false }) : reply(404, { error: { status: "NOT_FOUND", message: "Requested function was not found" } }); }) as unknown as typeof fetch));
    assert.deepEqual(await api.me(), { author: null, moderator: false });
    const error = await api.feed({}).catch((value: CommunityError) => value);
    assert.ok(error instanceof CommunityError);
    assert.equal(LumeoCommunity.closed(error), true);
    assert.deepEqual(calls, ["https://x/functions/v1/community/me", "https://x/functions/v1/community/feed"]);
  });
});

describe("App: o que muda e o que fica só no Android", () => {
  it("conta pessoal no site; a importação nativa continua só no Android; sair recarrega no login", () => {
    const app = read("src/core/App.ts");
    assert.match(app, /private readonly personal = this\.personalAndroid \|\| FirebaseAccount\.web;/);
    assert.match(app, /if \(this\.personalAndroid\) return new ImportManager/);
    assert.match(app, /await FirebaseAccount\.closeApp\(\)\.catch\(\(\) => undefined\);\s*window\.location\.replace\("\/library"\)/);
    assert.match(read("src/services/FirebaseAccount.ts"), /return FirebaseAccount\.native \? NativeFirebaseAccount\.current\(\) : WebFirebaseAccount\.current\(\);/);
    const csp = read("vercel.json");
    assert.match(csp, /identitytoolkit\.googleapis\.com/);
    assert.match(csp, /frame-src https:\/\/\*\.firebaseapp\.com/);
  });
});
