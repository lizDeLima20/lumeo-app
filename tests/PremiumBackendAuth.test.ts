import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import * as backendDeletion from "../supabase/functions/_shared/accountDeletionPolicy.ts";
import { base64url, fromBase64url } from "../supabase/functions/_shared/base64url.ts";
import * as backend from "../supabase/functions/_shared/entitlement.ts";
import { HttpFirebaseAdmin } from "../supabase/functions/_shared/firebaseAdmin.ts";
import { FIREBASE_KEYS_URL, FirebaseTokenVerifier, bearer } from "../supabase/functions/_shared/firebaseToken.ts";
import { GoogleAccessToken, parseServiceAccount } from "../supabase/functions/_shared/googleServiceAccount.ts";
import { ApiError, secretMatches } from "../supabase/functions/_shared/http.ts";
import { HttpPlayApi, PlayError } from "../supabase/functions/_shared/play.ts";
import * as firebaseDeletion from "../functions/src/accountDeletionPolicy";

const RSA = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" } as const;
const now = Date.parse("2026-11-02T12:00:00Z"), seconds = now / 1000;
const keys = async () => await crypto.subtle.generateKey(RSA, true, ["sign", "verify"]) as CryptoKeyPair;
async function jwt(key: CryptoKey, claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "RS256", kid: "k1" }): Promise<string> {
  const body = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  return `${body}.${base64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body))))}`;
}
const claims = (extra: Record<string, unknown> = {}) => ({ aud: "lumeo-leitor", iss: "https://securetoken.google.com/lumeo-leitor", sub: "uid-1", iat: seconds - 10, exp: seconds + 3000, auth_time: seconds - 10, email: "a@example.com", email_verified: true, ...extra });

describe("Premium backend: the same rules as the Firebase functions", () => {
  it("entitlement.ts is the Firebase file itself, word for word", () => {
    const copy = readFileSync("supabase/functions/_shared/entitlement.ts", "utf8").split("\n").slice(2).join("\n");
    assert.equal(copy, readFileSync("functions/src/entitlement.ts", "utf8"));
    assert.equal(backend.accountTag("abc"), "9fafee0391d27b32e67258405af1613900c671d486cbc9423e6bef1aaaf92188", "the tag the Android app computes");
  });

  it("the deletion policy checks what the Firebase one checks", () => {
    const auth = { uid: "u", authTime: seconds, emailVerified: true };
    for (const policy of [backendDeletion, firebaseDeletion]) {
      assert.doesNotThrow(() => policy.requireRecentConfirmation(auth, "DELETE_ACCOUNT_AND_DATA", now));
      assert.throws(() => policy.requireRecentConfirmation({ ...auth, authTime: seconds - 301 }, "DELETE_ACCOUNT_AND_DATA", now), /RECENT_LOGIN_REQUIRED/);
      assert.throws(() => policy.requireRecentConfirmation(auth, "yes", now), /CONFIRMATION_REQUIRED/);
    }
    const items = [{ path: "p", family: "play_purchases" as const, data: { b: 1, a: 2 } }];
    assert.equal(backendDeletion.inventoryDigest(items), firebaseDeletion.inventoryDigest(items as never));
  });
});

describe("Premium backend: Firebase ID tokens", () => {
  const verifier = async (fetchCount = { n: 0 }) => {
    const pair = await keys(), jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const fetcher = (async (url: string) => { fetchCount.n++; assert.equal(url, FIREBASE_KEYS_URL); return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "k1" }] }), { headers: { "cache-control": "public, max-age=3600" } }); }) as typeof fetch;
    return { pair, verifier: new FirebaseTokenVerifier("lumeo-leitor", fetcher, () => now) };
  };

  it("accepts a token Google signed for this project, and caches Google's keys", async () => {
    const count = { n: 0 }, { pair, verifier: check } = await verifier(count);
    const user = await check.verify(await jwt(pair.privateKey, claims()));
    assert.deepEqual(user, { uid: "uid-1", email: "a@example.com", emailVerified: true, authTime: seconds - 10, issuedAt: seconds - 10 });
    await check.verify(await jwt(pair.privateKey, claims()));
    assert.equal(count.n, 1);
  });

  it("refuses other projects, other issuers, expired or future tokens, no user and foreign signatures", async () => {
    const { pair, verifier: check } = await verifier(), other = await keys();
    const refused = async (token: string) => { await assert.rejects(check.verify(token), (error: unknown) => error instanceof ApiError && error.status === "UNAUTHENTICATED"); };
    await refused(await jwt(pair.privateKey, claims({ aud: "another-project" })));
    await refused(await jwt(pair.privateKey, claims({ iss: "https://securetoken.google.com/another-project" })));
    await refused(await jwt(pair.privateKey, claims({ exp: seconds - 1 })));
    await refused(await jwt(pair.privateKey, claims({ iat: seconds + 3600 })));
    await refused(await jwt(pair.privateKey, claims({ auth_time: seconds + 3600 })));
    await refused(await jwt(pair.privateKey, claims({ sub: "" })));
    await refused(await jwt(other.privateKey, claims()));
    await refused(await jwt(pair.privateKey, claims(), { alg: "none", kid: "k1" }));
    await refused(await jwt(pair.privateKey, claims(), { alg: "RS256", kid: "unknown" }));
    await refused("not.a.token");
  });

  it("tokens with made-up key ids do not make it ask Google again on every request", async () => {
    const count = { n: 0 }, { pair, verifier: check } = await verifier(count);
    await check.verify(await jwt(pair.privateKey, claims()));
    for (let i = 0; i < 5; i++) await assert.rejects(check.verify(await jwt(pair.privateKey, claims(), { alg: "RS256", kid: `made-up-${i}` })));
    assert.equal(count.n, 1);
  });

  it("reads only a Bearer token from the request", () => {
    assert.throws(() => bearer(new Request("https://x/")), /SIGN_IN_REQUIRED/);
    assert.equal(bearer(new Request("https://x/", { headers: { authorization: "Bearer abcdefghijklmnopqrstuvwxyz.1.2" } })), "abcdefghijklmnopqrstuvwxyz.1.2");
  });
});

describe("Premium backend: Google service accounts and APIs", () => {
  const serviceAccount = async () => {
    const pair = await keys(), pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8)).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
    return { pair, key: parseServiceAccount(JSON.stringify({ client_email: "verifier@lumeo-leitor.iam.gserviceaccount.com", private_key: pem, token_uri: "https://oauth2.googleapis.com/token" }))! };
  };

  it("signs the assertion with the key, asks once and reuses the token", async () => {
    const { pair, key } = await serviceAccount(), sent: string[] = [];
    const fetcher = (async (_url: string, init?: RequestInit) => { sent.push(String(init?.body)); return Response.json({ access_token: "ya29.test", expires_in: 3600 }); }) as typeof fetch;
    const token = new GoogleAccessToken(key, ["https://www.googleapis.com/auth/androidpublisher"], fetcher, () => now);
    assert.equal(await token.get(), "ya29.test"); assert.equal(await token.get(), "ya29.test");
    assert.equal(sent.length, 1);
    const assertion = new URLSearchParams(sent[0]).get("assertion")!, [header, body, signature] = assertion.split(".");
    assert.ok(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pair.publicKey, fromBase64url(signature!) as BufferSource, new TextEncoder().encode(`${header}.${body}`)));
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(body!)));
    assert.deepEqual(payload, { iss: "verifier@lumeo-leitor.iam.gserviceaccount.com", scope: "https://www.googleapis.com/auth/androidpublisher", aud: "https://oauth2.googleapis.com/token", iat: seconds, exp: seconds + 3600 });
  });

  it("a missing or malformed key is no key: the functions say they are not configured", () => {
    for (const raw of [undefined, "", "{", JSON.stringify({ client_email: "x" }), JSON.stringify({ client_email: "x", private_key: "nope" })]) assert.equal(parseServiceAccount(raw), null);
  });

  it("calls Google Play for this package with the token, and lists voided subscriptions too", async () => {
    const { key } = await serviceAccount(), urls: string[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "ya29.play" });
      urls.push(`${init?.method} ${url} ${(init?.headers as Record<string, string>).authorization}`);
      return url.includes("missing") ? new Response("{}", { status: 410 }) : Response.json({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE" });
    }) as typeof fetch;
    const play = new HttpPlayApi("com.lumeo.reader", new GoogleAccessToken(key, ["s"], fetcher, () => now), fetcher);
    assert.equal(await play.ready(), true);
    assert.equal((await play.subscription("tok/en")).subscriptionState, "SUBSCRIPTION_STATE_ACTIVE");
    await play.acknowledgeSubscription("lumeo_premium", "tok");
    await play.voided(123);
    await assert.rejects(play.subscription("missing"), (error: unknown) => error instanceof PlayError && error.httpStatus === 410);
    assert.deepEqual(urls.slice(0, 3), [
      "GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.lumeo.reader/purchases/subscriptionsv2/tokens/tok%2Fen Bearer ya29.play",
      "POST https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.lumeo.reader/purchases/subscriptions/lumeo_premium/tokens/tok:acknowledge Bearer ya29.play",
      "GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.lumeo.reader/purchases/voidedpurchases?startTime=123&maxResults=1000&type=1 Bearer ya29.play",
    ]);
    assert.equal(await new HttpPlayApi("com.lumeo.reader", null).ready(), false);
  });

  it("Firebase Authentication administration: looks up and deletes, and a user already gone is not an error", async () => {
    const { key } = await serviceAccount(), calls: string[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "ya29.admin" });
      calls.push(`${url.split("/").pop()} ${init?.body}`);
      if (url.endsWith("accounts:lookup")) return Response.json({ users: [{ localId: "u1", email: "a@example.com", emailVerified: true, validSince: "1700000000" }] });
      return Response.json({ error: { message: "USER_NOT_FOUND" } }, { status: 400 });
    }) as typeof fetch;
    const admin = new HttpFirebaseAdmin("lumeo-leitor", new GoogleAccessToken(key, ["s"], fetcher, () => now), fetcher);
    assert.deepEqual(await admin.lookup("u1"), { uid: "u1", email: "a@example.com", emailVerified: true, disabled: false, validSince: 1700000000 });
    await admin.deleteUser("u1");
    assert.deepEqual(calls, ['accounts:lookup {"localId":["u1"]}', 'accounts:delete {"localId":"u1"}']);
  });

  it("no SQL is ever built from values: every query is a fixed text with $n parameters", () => {
    const dir = "supabase/functions/_shared", files = readdirSync(dir).filter(name => name.endsWith(".ts"));
    for (const file of files) {
      const code = readFileSync(`${dir}/${file}`, "utf8");
      for (const call of code.matchAll(/\.query(?:<[^>]*>)?\(\s*`([^`]*)`/g)) assert.doesNotMatch(call[1]!, /\$\{/, `${file}: interpolated SQL`);
      for (const call of code.matchAll(/\.query(?:<[^>]*>)?\(\s*([A-Za-z_]\w*)\s*[,)]/g)) assert.fail(`${file}: SQL from a variable (${call[1]})`);
    }
  });

  it("secrets are compared in constant time, and a short one means not configured", () => {
    assert.equal(secretMatches("a".repeat(40), "a".repeat(40)), true);
    assert.equal(secretMatches("a".repeat(39), "a".repeat(40)), false);
    assert.equal(secretMatches(null, "a".repeat(40)), false);
    assert.throws(() => secretMatches("short", "short"), /NOT_CONFIGURED/);
  });
});
