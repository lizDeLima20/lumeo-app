// The Premium backend (supabase/functions) against a real Postgres (PGlite, in memory) with
// its migration, a simulated Google Play and simulated Firebase sign-ins. Nothing leaves the machine.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { after, afterEach } from "node:test";
import type { PlayProductPurchase } from "../../supabase/functions/_shared/entitlement.ts";
import type { AdminUser, FirebaseAdmin } from "../../supabase/functions/_shared/firebaseAdmin.ts";
import type { FirebaseUser, TokenVerifier } from "../../supabase/functions/_shared/firebaseToken.ts";
import { ApiError } from "../../supabase/functions/_shared/http.ts";
import { PlayError, type PlayApi, type PlaySubscriptionV2, type VoidedPurchase } from "../../supabase/functions/_shared/play.ts";
import type { Sql } from "../../supabase/functions/_shared/sql.ts";

export const MIGRATION = "supabase/migrations/202611020001_premium_backend.sql";
/** Applied after it, as in production: the rewarded videos' tables (same private schema). */
export const REWARDS_MIGRATION = "supabase/migrations/202611210001_ad_rewards.sql";
export const AUDIO_OFFLINE_MIGRATION = "supabase/migrations/202611230001_reward_audio_offline.sql";
export const CRON_SECRET = "c".repeat(40), ADMIN_SECRET = "a".repeat(40);

// Migrated once; each test works on its own copy. All are closed at the end, or the file never exits.
let migrated: Promise<PGlite> | null = null;
const open: PGlite[] = [];
after(async () => { for (const db of open.splice(0)) await db.close().catch(() => undefined); });
// Each test's own copy is a whole Postgres in WebAssembly (hundreds of MB): closed as soon as that test
// ends. Kept until the end of the file they added up - RewardsBackend alone reached 9.6 GB - and with
// the editor running the machine ran out of memory. The migrated templates stay open (they are reused).
const perTest: PGlite[] = [];
afterEach(async () => { for (const db of perTest.splice(0)) await db.close().catch(() => undefined); });
let premiumOnly: Promise<PGlite> | null = null;
/** A database with every migration; `{ rewards: false }`: only the Premium one, as before the rewards migrations are applied. */
export async function database(options: { rewards?: boolean } = {}): Promise<Sql> {
  migrated ??= PGlite.create().then(async db => { open.push(db); await db.exec(readFileSync(MIGRATION, "utf8")); await db.exec(readFileSync(REWARDS_MIGRATION, "utf8")); await db.exec(readFileSync(AUDIO_OFFLINE_MIGRATION, "utf8")); return db; });
  premiumOnly ??= options.rewards === false ? PGlite.create().then(async db => { open.push(db); await db.exec(readFileSync(MIGRATION, "utf8")); return db; }) : null;
  const db = await (await (options.rewards === false ? premiumOnly! : migrated)).clone();
  perTest.push(db);
  const wrap = (runner: { query: PGlite["query"] }): Sql => ({
    query: async <T>(text: string, params: readonly unknown[] = []) => (await runner.query<T>(text, params as unknown[])).rows,
    transaction: work => db.transaction(tx => work(wrap(tx))),
  });
  return wrap(db);
}

export class Clock { public constructor(public at = Date.parse("2026-11-02T12:00:00Z")) {} public now = (): number => this.at; public advance(ms: number): void { this.at += ms; } }

/** Google Play as the Developer API answers, per purchase token. */
export class FakePlay implements PlayApi {
  public readonly subscriptions = new Map<string, PlaySubscriptionV2>();
  public readonly products = new Map<string, PlayProductPurchase>();
  public readonly acks: string[] = [];
  public voidedPurchases: VoidedPurchase[] = [];
  public voidedSince: number[] = [];
  public calls = 0;
  public down = false;
  public failAck = false;
  public credentials = true;

  public async ready() { return this.credentials; }
  public async subscription(token: string) {
    this.calls++; this.check();
    const found = this.subscriptions.get(token);
    if (!found) throw new PlayError(404);
    return structuredClone(found);
  }
  public async product(productId: string, token: string) {
    this.calls++; this.check();
    const found = this.products.get(`${productId}:${token}`);
    if (!found) throw new PlayError(404);
    return structuredClone(found);
  }
  public async acknowledgeSubscription(productId: string, token: string) {
    this.check(); if (this.failAck) throw new PlayError(500);
    this.acks.push(`subscription:${productId}:${token}`);
    const found = this.subscriptions.get(token); if (found) found.acknowledgementState = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
  }
  public async acknowledgeProduct(productId: string, token: string) {
    this.check(); if (this.failAck) throw new PlayError(500);
    this.acks.push(`product:${productId}:${token}`);
    const found = this.products.get(`${productId}:${token}`); if (found) found.acknowledgementState = 1;
  }
  public async voided(startTime: number) { this.check(); this.voidedSince.push(startTime); return { voidedPurchases: this.voidedPurchases }; }
  private check(): void { if (this.down) throw new TypeError("error sending request for url (https://androidpublisher.googleapis.com/.../tokens/secret-token)"); }
}

/** A subscription as purchases.subscriptionsv2.get returns it. */
export function subscription(owner: string | null, expiryTime: string, state = "SUBSCRIPTION_STATE_ACTIVE", acknowledged = false, extra: Partial<PlaySubscriptionV2> = {}): PlaySubscriptionV2 {
  return {
    subscriptionState: state, acknowledgementState: acknowledged ? "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED" : "ACKNOWLEDGEMENT_STATE_PENDING",
    lineItems: [{ productId: "lumeo_premium", expiryTime }], ...(owner ? { externalAccountIdentifiers: { obfuscatedExternalAccountId: owner } } : {}), ...extra,
  };
}

/** Firebase sign-ins by bearer token: "firebase-test-token-for-<uid>" (any extra fields per user). */
export class FakeAuth implements TokenVerifier {
  public readonly users = new Map<string, Partial<FirebaseUser>>();
  public constructor(private readonly clock: Clock) {}
  public async verify(token: string): Promise<FirebaseUser> {
    const uid = /^firebase-test-token-for-([\w-]+)$/.exec(token)?.[1];
    if (!uid) throw new ApiError("UNAUTHENTICATED", "INVALID_TOKEN");
    const now = this.clock.now() / 1000;
    return { uid, email: `${uid}@example.com`, emailVerified: true, authTime: now - 60, issuedAt: now - 60, ...this.users.get(uid) };
  }
}

export class FakeAdmin implements FirebaseAdmin {
  public readonly users = new Map<string, AdminUser>();
  public readonly deleted: string[] = [];
  public failDelete = false;
  public async lookup(uid: string) { return this.users.get(uid) ?? null; }
  public async deleteUser(uid: string) { if (this.failDelete) throw new Error("FIREBASE_ADMIN_503"); this.deleted.push(uid); this.users.delete(uid); }
  public add(uid: string, extra: Partial<AdminUser> = {}): void { this.users.set(uid, { uid, email: `${uid}@example.com`, emailVerified: true, disabled: false, validSince: null, ...extra }); }
}

export async function call(handler: (request: Request) => Promise<Response>, path: string, options: { uid?: string; body?: unknown; headers?: Record<string, string>; method?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", ...options.headers };
  if (options.uid) headers.authorization = `Bearer firebase-test-token-for-${options.uid}`;
  const response = await handler(new Request(`https://lumeo-premium.supabase.co/functions/v1${path}`, { method: options.method ?? "POST", headers, body: options.method === "GET" ? undefined : JSON.stringify(options.body ?? {}) }));
  return { status: response.status, body: await response.json() as Record<string, unknown> & { error?: { status: string; message: string } } };
}
