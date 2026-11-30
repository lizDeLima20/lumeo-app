import {
  PRODUCTS, belongsToAnotherAccount, evaluateLifetime, evaluateSubscription, hashEmail, hashToken, hotmartBuyerApproved, resolveEntitlement, shouldRecheckPlay,
  type Entitlement, type EntitlementRecord, type HotmartBuyer,
} from "./entitlement.ts";
import { bearer, type FirebaseUser, type TokenVerifier } from "./firebaseToken.ts";
import { assertWritable, deletionPending, purchaseGuarded } from "./guards.ts";
import { ApiError, body, consoleLog, failure, json, route, secretMatches, type Log } from "./http.ts";
import { PlayError, type PlayApi } from "./play.ts";
import { iso, lockAccount, millis, type Sql } from "./sql.ts";

/**
 * Lumeo Premium bought on Google Play, as functions/src/index.ts did it on Firebase: the app never
 * decides Premium. Each purchase token is read from the Google Play Developer API, tied to the
 * Lumeo account Play names as its buyer, acknowledged (or Play refunds it in three days) and kept.
 * Premium is what entitlement.ts makes of the stored purchases, read again from Play when due.
 */
export interface PremiumDeps { sql: Sql; play: PlayApi; auth: TokenVerifier; cronSecret: string; now?: () => number; log?: Log }

type Kind = "subscription" | "lifetime";
interface PurchaseInput { productId: string; purchaseToken: string; kind: Kind }
interface PurchaseRow { token_hash: string; uid: string; kind: Kind; product_id: string; purchase_token: string; state: string; active: boolean; expires_at: unknown; acknowledged: boolean }
interface PlayRead { kind: Kind; productId: string; active: boolean; state: string; expiresAt: string | null; needsAck: boolean; acknowledged: boolean; ownerTag: string | null; linkedToken: string | null }
export type PremiumAnswer = Entitlement & { /** Token hashes of the subscriptions paid now: the app's offline grace only trusts these. */ confirmed: string[] };

/** Requests per account and hour: plenty for a person, and the Play API quota stays safe. */
export const LIMITS = { health: 120, verify: 30, restore: 10, entitlement: 120 } as const;
const MAX_RESTORE = 10, MAX_REFRESH = 10, CRON_BATCH = 100, VOIDED_PAGES = 20, HOUR = 3_600_000, DAY = 86_400_000;

export function premiumHandler(deps: PremiumDeps): (request: Request) => Promise<Response> {
  const service = new PremiumService(deps), log = deps.log ?? consoleLog;
  return async request => {
    try {
      if (request.method !== "POST") return json({ error: { status: "INVALID_ARGUMENT", message: "POST_ONLY" } }, 405);
      const path = route(request, "premium");
      if (path === "/cron") {
        if (!secretMatches(request.headers.get("x-lumeo-cron"), deps.cronSecret)) throw new ApiError("PERMISSION_DENIED", "CRON_SECRET");
        return json(await service.cron());
      }
      const user = await deps.auth.verify(bearer(request)), input = await body(request);
      switch (path) {
        case "/health": return json(await service.health(user));
        case "/verify": return json(await service.verify(user, input));
        case "/restore": return json(await service.restore(user, input));
        case "/entitlement": return json(await service.entitlement(user));
        default: throw new ApiError("NOT_FOUND", "UNKNOWN_ROUTE");
      }
    } catch (error) { return failure(error, log); }
  };
}

export class PremiumService {
  private readonly now: () => number;
  private readonly log: Log;
  public constructor(private readonly deps: PremiumDeps) { this.now = deps.now ?? Date.now; this.log = deps.log ?? consoleLog; }

  /**
   * Whether a new purchase may start. Without this server answering, Google Play would take the
   * money and give it back three days later with no Premium in between, so the app sells nothing.
   * It never touches anyone's Premium.
   */
  public async health(user: FirebaseUser): Promise<{ purchasesEnabled: boolean; reason?: string }> {
    await this.limit(user.uid, "health");
    const settings = new Map((await this.deps.sql.query<{ key: string; value: unknown }>("select key, value from premium.settings where key in ('purchases_enabled', 'purchase_testers')")).map(row => [row.key, row.value]));
    // Closed for everyone but the listed test accounts until the real tests pass (docs/PREMIUM_BACKEND.md).
    const tester = Array.isArray(settings.get("purchase_testers")) && (settings.get("purchase_testers") as unknown[]).includes(user.uid);
    if (settings.get("purchases_enabled") !== true && !tester) return { purchasesEnabled: false, reason: "PAUSED" };
    if (!await this.deps.play.ready()) return { purchasesEnabled: false, reason: "PLAY_UNAVAILABLE" };
    return { purchasesEnabled: true };
  }

  /** Right after a purchase: verify, link to this account, acknowledge, answer with the entitlement. */
  public async verify(user: FirebaseUser, input: Record<string, unknown>): Promise<PremiumAnswer & { acknowledged: boolean }> {
    const purchase = purchaseInput(input);
    await this.limit(user.uid, "verify");
    const acknowledged = await this.verifyOne(user.uid, purchase);
    return { ...await this.current(user, false), acknowledged };
  }

  /** "Restaurar compras" and a new phone: every purchase Play lists on the device, then the state. */
  public async restore(user: FirebaseUser, input: Record<string, unknown>): Promise<PremiumAnswer & { results: Array<{ productId: string; status: string }> }> {
    const list = input.purchases;
    if (!Array.isArray(list) || list.length > MAX_RESTORE) throw new ApiError("INVALID_ARGUMENT", "INVALID_PURCHASES");
    const purchases = list.map(item => purchaseInput(item && typeof item === "object" ? item as Record<string, unknown> : {}));
    await this.limit(user.uid, "restore");
    const results: Array<{ productId: string; status: string }> = [];
    for (const purchase of purchases) {
      try { await this.verifyOne(user.uid, purchase); results.push({ productId: purchase.productId, status: "OK" }); }
      catch (error) { if (!(error instanceof ApiError)) throw error; results.push({ productId: purchase.productId, status: error.message }); }
    }
    return { ...await this.current(user, true), results };
  }

  /** The account's Premium, asked when the app opens. Also works on a phone that bought nothing. */
  public async entitlement(user: FirebaseUser): Promise<PremiumAnswer> {
    await this.limit(user.uid, "entitlement");
    return this.current(user, true);
  }

  /**
   * Daily (pg_cron): refunds and chargebacks Play lists as voided lose Premium; subscriptions that
   * end within a day, or are still unacknowledged, are read again (renewed, canceled, expired).
   */
  public async cron(): Promise<{ voided: number; rechecked: number; failed: number }> {
    const sql = this.deps.sql, now = this.now();
    const [last] = await sql.query<{ started_at: unknown }>("select started_at from premium.cron_runs where finished_at is not null order by started_at desc limit 1");
    // Play refuses a start more than 30 days back (HTTP 400): 29 leaves room for the request's own delay.
    const since = Math.max(now - 29 * DAY, (millis(last?.started_at) ?? 0) - DAY);
    let voided = 0, rechecked = 0, failed = 0, page: string | undefined;
    const recheck = (row: PurchaseRow) => this.refresh(row).then(() => { rechecked++; }, error => { failed++; this.log("PLAY_REFRESH_FAILED", { reason: reason(error) }); });
    try {
      for (let pages = 0; pages < VOIDED_PAGES; pages++) {
        const answer = await this.deps.play.voided(since, page);
        for (const item of answer.voidedPurchases ?? []) {
          if (!item.purchaseToken) continue;
          const [row] = await sql.query<PurchaseRow>("select * from premium.play_purchases where token_hash = $1", [hashToken(item.purchaseToken)]);
          if (!row || await deletionPending(sql, row.uid)) continue;
          await sql.query("update premium.play_purchases set active = false, voided_at = $2::timestamptz, voided_reason = $3, updated_at = $4::timestamptz where token_hash = $1",
            [row.token_hash, iso(Number(item.voidedTimeMillis) || now), Number.isInteger(item.voidedReason) ? item.voidedReason : null, iso(now)]);
          voided++;
          // Play stays the truth: a refund that revoked the purchase reads as ended; one that did not (the
          // developer refunded but kept access) reads as active again.
          await recheck(row);
        }
        page = answer.tokenPagination?.nextPageToken;
        if (!page) break;
      }
    } catch (error) { failed++; this.log("PLAY_VOIDED_FAILED", { reason: reason(error) }); }
    const due = await sql.query<PurchaseRow>("select * from premium.play_purchases where active and (expires_at < $1::timestamptz or not acknowledged) order by expires_at nulls first limit $2", [iso(now + DAY), CRON_BATCH]);
    for (const row of due) await recheck(row);
    await sql.query("delete from premium.request_log where at < $1::timestamptz", [iso(now - DAY)]);
    await sql.query("delete from premium.deletion_challenges where expires_at < $1::timestamptz", [iso(now)]);
    await sql.query("insert into premium.cron_runs (started_at, finished_at, voided, rechecked, failed) values ($1::timestamptz, $2::timestamptz, $3, $4, $5)", [iso(now), iso(this.now()), voided, rechecked, failed]);
    this.log("CRON_DONE", { voided, rechecked, failed });
    return { voided, rechecked, failed };
  }

  /** Verifies one purchase and stores it for this account; true when it ends up acknowledged. */
  private async verifyOne(uid: string, purchase: PurchaseInput): Promise<boolean> {
    // Play first: only the account Play confirms as the buyer may link the token.
    const read = await this.read(uid, purchase), tokenHash = hashToken(purchase.purchaseToken);
    await this.deps.sql.transaction(async tx => {
      await lockAccount(tx, uid);
      await assertWritable(tx, uid);
      if (await purchaseGuarded(tx, tokenHash)) throw new ApiError("FAILED_PRECONDITION", "DELETED_PURCHASE_REQUIRES_SUPPORT");
      const [owner] = await tx.query<{ uid: string }>("select uid from premium.play_purchases where token_hash = $1 for update", [tokenHash]);
      if (owner && owner.uid !== uid) throw new ApiError("PERMISSION_DENIED", "PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT");
      await this.store(tx, uid, purchase, tokenHash, read);
    });
    return this.acknowledge(purchase, tokenHash, read);
  }

  /** Reads a stored purchase from Play again (renewal, cancellation, expiry, refund) and stores it. */
  private async refresh(row: PurchaseRow): Promise<void> {
    const purchase: PurchaseInput = { kind: row.kind, productId: row.product_id, purchaseToken: row.purchase_token };
    const read = await this.read(row.uid, purchase);
    const stored = await this.deps.sql.transaction(async tx => {
      await lockAccount(tx, row.uid);
      if (await deletionPending(tx, row.uid) || await purchaseGuarded(tx, row.token_hash)) return false;
      await this.store(tx, row.uid, purchase, row.token_hash, read);
      return true;
    });
    if (stored) await this.acknowledge(purchase, row.token_hash, read);
  }

  private async read(uid: string, purchase: PurchaseInput): Promise<PlayRead> {
    let read: PlayRead;
    try {
      if (purchase.kind === "subscription") {
        const answer = await this.deps.play.subscription(purchase.purchaseToken), verdict = evaluateSubscription(answer, this.now());
        // A token of some other product (another app of the same account) is not a Lumeo purchase.
        if (!verdict.productId && answer.lineItems?.length) throw new ApiError("INVALID_ARGUMENT", "UNKNOWN_PRODUCT");
        read = { kind: "subscription", productId: verdict.productId ?? purchase.productId, active: verdict.active, state: verdict.state, expiresAt: verdict.expiresAt, needsAck: verdict.needsAck,
          acknowledged: answer.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED", ownerTag: verdict.ownerTag, linkedToken: answer.linkedPurchaseToken ?? null };
      } else {
        const answer = await this.deps.play.product(purchase.productId, purchase.purchaseToken), verdict = evaluateLifetime(answer);
        read = { kind: "lifetime", productId: purchase.productId, active: verdict.active, state: verdict.pending ? "PENDING" : verdict.active ? "PURCHASED" : "CANCELED", expiresAt: null,
          needsAck: verdict.needsAck, acknowledged: answer.acknowledgementState === 1, ownerTag: verdict.ownerTag, linkedToken: null };
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // 400/404/410: Play knows no such purchase. Anything else is Play or the network failing now.
      if (error instanceof PlayError && [400, 404, 410].includes(error.httpStatus)) throw new ApiError("INVALID_ARGUMENT", "INVALID_PURCHASE");
      this.log("PLAY_READ_FAILED", { kind: purchase.kind, reason: reason(error) });
      throw new ApiError("UNAVAILABLE", "PLAY_VERIFY_FAILED");
    }
    if (belongsToAnotherAccount(read.ownerTag, uid)) throw new ApiError("PERMISSION_DENIED", "PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT");
    return read;
  }

  /** Each purchase under its own token: an old or expired subscription never overwrites the one paid now. */
  private async store(tx: Sql, uid: string, purchase: PurchaseInput, tokenHash: string, read: PlayRead): Promise<void> {
    const now = iso(this.now());
    await tx.query(`insert into premium.play_purchases (token_hash, uid, kind, product_id, purchase_token, state, active, expires_at, acknowledged, linked_token_hash, checked_at, updated_at)
      values ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9, $10, $11::timestamptz, $11::timestamptz)
      on conflict (token_hash) do update set product_id = excluded.product_id, state = excluded.state, active = excluded.active, expires_at = excluded.expires_at,
        acknowledged = premium.play_purchases.acknowledged or excluded.acknowledged, linked_token_hash = excluded.linked_token_hash, checked_at = excluded.checked_at, updated_at = excluded.updated_at`,
      [tokenHash, uid, read.kind, read.productId, purchase.purchaseToken, read.state, read.active, read.expiresAt, read.acknowledged, read.linkedToken ? hashToken(read.linkedToken) : null, now]);
    // Subscribing again after a change of plan or a lapse: Play links the new token to the old one.
    if (read.linkedToken) await tx.query("update premium.play_purchases set active = false, state = 'SUPERSEDED', updated_at = $3::timestamptz where token_hash = $1 and uid = $2", [hashToken(read.linkedToken), uid, now]);
  }

  /** Acknowledges a paid purchase still waiting for it. A failure keeps Premium and is retried by the
   *  app (it resends unacknowledged purchases on every start) and by the daily job. */
  private async acknowledge(purchase: PurchaseInput, tokenHash: string, read: PlayRead): Promise<boolean> {
    if (!read.needsAck) return read.acknowledged;
    try {
      if (read.kind === "subscription") await this.deps.play.acknowledgeSubscription(read.productId, purchase.purchaseToken);
      else await this.deps.play.acknowledgeProduct(read.productId, purchase.purchaseToken);
    } catch (error) { this.log("PLAY_ACK_FAILED", { kind: read.kind, reason: reason(error) }); return false; }
    await this.deps.sql.query("update premium.play_purchases set acknowledged = true, updated_at = $2::timestamptz where token_hash = $1", [tokenHash, iso(this.now())]);
    return true;
  }

  /**
   * The account's Premium from what is stored, after asking Play again when due (always without
   * Premium, daily with Premium from Play: notifications are not used, so this is how renewals and
   * refunds arrive). If Play cannot be reached the stored answer stands: nobody loses Premium to an outage.
   */
  private async current(user: FirebaseUser, recheck: boolean): Promise<PremiumAnswer> {
    const sql = this.deps.sql, uid = user.uid, now = this.now(), hotmart = await this.hotmart(user);
    let rows = await this.rows(uid);
    if (recheck && rows.length && !await deletionPending(sql, uid)) {
      const [account] = await sql.query<{ play_checked_at: unknown }>("select play_checked_at from premium.accounts where uid = $1", [uid]);
      if (shouldRecheckPlay(resolveEntitlement(record(rows, hotmart), now), millis(account?.play_checked_at) ?? undefined, now)) {
        for (const row of rows.slice(0, MAX_REFRESH)) await this.refresh(row).catch(error => this.log("PLAY_REFRESH_FAILED", { reason: reason(error) }));
        await sql.transaction(async tx => {
          await lockAccount(tx, uid);
          if (await deletionPending(tx, uid)) return;
          await tx.query("insert into premium.accounts (uid, play_checked_at, updated_at) values ($1, $2::timestamptz, $2::timestamptz) on conflict (uid) do update set play_checked_at = excluded.play_checked_at, updated_at = excluded.updated_at", [uid, iso(now)]);
        });
        rows = await this.rows(uid);
      }
    }
    const entitlement = resolveEntitlement(record(rows, hotmart), now);
    const confirmed = entitlement.source === "play_subscription" ? rows.filter(row => row.kind === "subscription" && row.active && (millis(row.expires_at) ?? 0) > now).map(row => row.token_hash) : [];
    return { ...entitlement, confirmed };
  }

  private rows(uid: string): Promise<PurchaseRow[]> {
    return this.deps.sql.query<PurchaseRow>("select * from premium.play_purchases where uid = $1 order by updated_at desc", [uid]);
  }

  /** Hotmart buyers keep Premium on the Lumeo account with the same, verified e-mail (no deletion under way). */
  private async hotmart(user: FirebaseUser): Promise<boolean> {
    if (!user.email || !user.emailVerified) return false;
    const emailHash = hashEmail(user.email), sql = this.deps.sql;
    if ((await sql.query("select 1 from premium.deletion_email_guards where email_hash = $1", [emailHash])).length) return false;
    const [buyer] = await sql.query<{ purchases: HotmartBuyer["purchases"] }>("select purchases from premium.hotmart_buyers where email_hash = $1", [emailHash]);
    return hotmartBuyerApproved(buyer ? { purchases: buyer.purchases } : undefined);
  }

  private async limit(uid: string, action: keyof typeof LIMITS): Promise<void> {
    const now = this.now();
    await this.deps.sql.transaction(async tx => {
      await lockAccount(tx, uid);
      if (await deletionPending(tx, uid)) return; // nothing new is written for an account being deleted
      const [row] = await tx.query<{ count: number | string }>("select count(*)::int as count from premium.request_log where uid = $1 and action = $2 and at > $3::timestamptz", [uid, action, iso(now - HOUR)]);
      if (Number(row?.count ?? 0) >= LIMITS[action]) throw new ApiError("RESOURCE_EXHAUSTED", "TOO_MANY_REQUESTS");
      await tx.query("insert into premium.request_log (uid, action, at) values ($1, $2, $3::timestamptz)", [uid, action, iso(now)]);
    });
  }
}

function purchaseInput(input: Record<string, unknown>): PurchaseInput {
  const { productId, purchaseToken, kind } = input;
  if (typeof purchaseToken !== "string" || purchaseToken.length < 10 || purchaseToken.length > 4096) throw new ApiError("INVALID_ARGUMENT", "INVALID_TOKEN");
  if (kind !== "subscription" && kind !== "lifetime") throw new ApiError("INVALID_ARGUMENT", "INVALID_KIND");
  const known = kind === "subscription" ? PRODUCTS.subscriptions : PRODUCTS.lifetime;
  if (typeof productId !== "string" || !known.includes(productId)) throw new ApiError("INVALID_ARGUMENT", "UNKNOWN_PRODUCT");
  return { productId, purchaseToken, kind };
}

/** The stored purchases in the shape entitlement.ts decides on. */
function record(rows: readonly PurchaseRow[], hotmart: boolean): EntitlementRecord {
  const date = (value: unknown) => { const ms = millis(value); return ms === null ? null : iso(ms); };
  return {
    playSubscriptions: Object.fromEntries(rows.filter(row => row.kind === "subscription").map(row => [row.token_hash, { productId: row.product_id, expiresAt: date(row.expires_at), active: row.active, state: row.state }])),
    playLifetimes: Object.fromEntries(rows.filter(row => row.kind === "lifetime").map(row => [row.token_hash, { productId: row.product_id, active: row.active }])),
    hotmart: { active: hotmart },
  };
}

/** A code for the logs. Free text is dropped: a network error's message can carry the URL, and with it a purchase token. */
const reason = (error: unknown) => error instanceof Error ? (/^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : error.name) : "unknown";
