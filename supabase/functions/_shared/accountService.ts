import { createHash } from "node:crypto";
import { DELETION_FAMILIES, inventoryDigest, requireRecentConfirmation, retainedFields, validateApproval, validateChallenge, type DeletionApproval, type DeletionItem } from "./accountDeletionPolicy.ts";
import { accountTag, hashEmail, hashToken } from "./entitlement.ts";
import type { AdminUser, FirebaseAdmin } from "./firebaseAdmin.ts";
import { bearer, type FirebaseUser, type TokenVerifier } from "./firebaseToken.ts";
import { ApiError, body, consoleLog, failure, json, route, secretMatches, type Log } from "./http.ts";
import { iso, lockAccount, millis, type Sql } from "./sql.ts";
import { eraseCommunity } from "./communityService.ts";
import { eraseLibrary } from "./librarySyncService.ts";

/** The rewarded videos' tables (202611210001, 202611230001), each with its own fixed erase. */
type Query = Pick<Sql, "query">;
/** The synced library (202612010001) and the Community (202611290001): erased only where applied. */
export const ACCOUNT_DATA_ERASES: ReadonlyArray<readonly [table: string, erase: (sql: Query, uid: string) => Promise<unknown>]> = [
  ["library.items", eraseLibrary],
  ["community.authors", eraseCommunity],
];
export const REWARD_ERASES: ReadonlyArray<readonly [table: string, erase: (sql: Query, uid: string) => Promise<unknown>]> = [
  ["premium.reward_tickets", (sql, uid) => sql.query("delete from premium.reward_tickets where uid = $1", [uid])],
  ["premium.reward_credits", (sql, uid) => sql.query("delete from premium.reward_credits where uid = $1", [uid])],
  ["premium.reward_links", (sql, uid) => sql.query("delete from premium.reward_links where uid = $1", [uid])],
  ["premium.reward_download_holds", (sql, uid) => sql.query("delete from premium.reward_download_holds where uid = $1", [uid])],
  ["premium.reward_local_holds", (sql, uid) => sql.query("delete from premium.reward_local_holds where uid = $1", [uid])],
  ["premium.reward_audio_chapters", (sql, uid) => sql.query("delete from premium.reward_audio_chapters where uid = $1", [uid])],
  ["premium.reward_local_grants", (sql, uid) => sql.query("delete from premium.reward_local_grants where uid = $1", [uid])],
];

/**
 * Account deletion as Google Play requires it (asked in the app or through the web page, then the
 * account and its data deleted), with the design of functions/src/accountDeletion.ts: the app only
 * registers a request; an operator reviews what each family of data holds, approves what is
 * deleted and what is retained and why, and only then account-admin erases the data and the
 * Firebase Authentication user. Nothing is erased without that approval.
 */
export interface AccountDeps { sql: Sql; auth: TokenVerifier; admin: FirebaseAdmin | null; adminToken: string; now?: () => number; log?: Log; newId?: () => string; newSecret?: () => string }

/** The official support and privacy contact, as in the app and the privacy policy. */
export const SUPPORT_CONTACT = "delima20k@gmail.com";
const CHALLENGE_MS = 30 * 60_000;
interface DeletionRow { account_tag: string; request_id: string; uid: string | null; email_hash: string | null; status: string; stage: string; approval: DeletionApproval | null; inventory_digest: string | null }

/** In the app: POST /account/deletion and /account/deletion-status, signed in with Firebase. */
export function accountHandler(deps: AccountDeps): (request: Request) => Promise<Response> {
  const service = new AccountService(deps), log = deps.log ?? consoleLog;
  return async request => {
    try {
      if (request.method !== "POST") return json({ error: { status: "INVALID_ARGUMENT", message: "POST_ONLY" } }, 405);
      const user = await deps.auth.verify(bearer(request)), input = await body(request);
      switch (route(request, "account")) {
        case "/deletion": return json(await service.requestDeletion(user, input));
        case "/deletion-status": return json(await service.status(user));
        default: throw new ApiError("NOT_FOUND", "UNKNOWN_ROUTE");
      }
    } catch (error) { return failure(error, log); }
  };
}

/** The operator's tool (scripts/premium-account-deletion.mjs), with the x-lumeo-admin secret. */
export function accountAdminHandler(deps: AccountDeps): (request: Request) => Promise<Response> {
  const service = new AccountService(deps), log = deps.log ?? consoleLog;
  return async request => {
    try {
      if (request.method !== "POST") return json({ error: { status: "INVALID_ARGUMENT", message: "POST_ONLY" } }, 405);
      if (!secretMatches(request.headers.get("x-lumeo-admin"), deps.adminToken)) throw new ApiError("PERMISSION_DENIED", "ADMIN_SECRET");
      const input = await body(request, 65_536);
      switch (route(request, "account-admin")) {
        case "/inventory": return json(await service.inventory(input));
        case "/approve": return json(await service.approve(input));
        case "/execute": return json(await service.execute(input));
        case "/support-challenge": return json(await service.supportChallenge(input));
        case "/support-request": return json(await service.supportRequest(input));
        default: throw new ApiError("NOT_FOUND", "UNKNOWN_ROUTE");
      }
    } catch (error) { return failure(error, log); }
  };
}

export class AccountService {
  private readonly now: () => number;
  private readonly log: Log;
  public constructor(private readonly deps: AccountDeps) { this.now = deps.now ?? Date.now; this.log = deps.log ?? consoleLog; }

  /** Asked in the app right after confirming with Google: a verified account, a sign-in of the last
   *  five minutes that was not revoked since, and the explicit confirmation. Asking twice is safe. */
  public async requestDeletion(user: FirebaseUser, input: Record<string, unknown>) {
    try { requireRecentConfirmation({ uid: user.uid, authTime: user.authTime, emailVerified: user.emailVerified }, input.confirmation, this.now()); }
    catch (error) { throw new ApiError("FAILED_PRECONDITION", (error as Error).message); }
    const account = await this.verifiedUser(user.uid);
    if (account.validSince && user.authTime < account.validSince) throw new ApiError("UNAUTHENTICATED", "TOKEN_REVOKED");
    return this.createRequest(user.uid, hashEmail(account.email!), "app");
  }

  public async status(user: FirebaseUser) {
    const [row] = await this.deps.sql.query<DeletionRow>("select * from premium.account_deletions where account_tag = $1", [accountTag(user.uid)]);
    return row ? receipt(row) : { status: "none" };
  }

  /** What the request covers, as counts and a digest (never the data itself), for the review. */
  public async inventory(input: Record<string, unknown>) {
    const uid = uidOf(input), job = await this.job(this.deps.sql, uid);
    if (!job.uid) throw new ApiError("FAILED_PRECONDITION", "REQUEST_COMPLETED");
    const items = await inventory(this.deps.sql, job.uid, job.email_hash);
    return { requestId: job.request_id, status: job.status, inventoryDigest: inventoryDigest(items), counts: Object.fromEntries(DELETION_FAMILIES.map(family => [family, items.filter(item => item.family === family).length])) };
  }

  /** The operator's decisions (accountDeletionPolicy.validateApproval) for exactly the data reviewed. */
  public async approve(input: Record<string, unknown>) {
    const uid = uidOf(input), approval = input.approval as DeletionApproval;
    return this.deps.sql.transaction(async tx => {
      await lockAccount(tx, uid);
      const job = await this.job(tx, uid, true);
      if (!["requested", "needs_review"].includes(job.status)) throw new ApiError("FAILED_PRECONDITION", "REQUEST_NOT_PENDING");
      const digest = inventoryDigest(await inventory(tx, uid, job.email_hash));
      try { validateApproval(approval, digest); } catch (error) { throw new ApiError("FAILED_PRECONDITION", (error as Error).message); }
      await tx.query("update premium.account_deletions set approval = $2::jsonb, inventory_digest = $3, status = 'approved', approved_at = $4::timestamptz, reason = null where account_tag = $1",
        [job.account_tag, JSON.stringify(approval), digest, iso(this.now())]);
      return { requestId: job.request_id, status: "approved" };
    });
  }

  /**
   * Erases what was approved, in one transaction (guards and retained fields written in the same
   * one), then the Firebase Authentication user, then closes the request keeping only its receipt.
   * Data changed since the review sends it back to review; a Firebase failure is resumed by
   * running it again, without touching the data a second time.
   */
  public async execute(input: Record<string, unknown>) {
    const uid = uidOf(input), admin = this.deps.admin;
    if (!admin) throw new ApiError("UNAVAILABLE", "DELETION_NOT_CONFIGURED");
    const tag = accountTag(uid);
    const step = await this.deps.sql.transaction(async tx => {
      await lockAccount(tx, uid);
      const job = await this.job(tx, uid, true);
      if (job.status === "completed") return { job, outcome: "completed" as const };
      if (job.stage === "data_deleted") return { job, outcome: "delete-user" as const };
      if (job.status !== "approved") throw new ApiError("FAILED_PRECONDITION", "NOT_APPROVED");
      const approval = job.approval!;
      try { validateApproval(approval, job.inventory_digest ?? ""); }
      catch { await review(tx, tag, "PRIVACY_DECISION_REQUIRED"); return { job, outcome: "review" as const, reason: "PRIVACY_DECISION_REQUIRED" }; }
      const items = await inventory(tx, uid, job.email_hash);
      if (inventoryDigest(items) !== approval.inventoryDigest) { await review(tx, tag, "INVENTORY_CHANGED"); return { job, outcome: "review" as const, reason: "INVENTORY_CHANGED" }; }
      for (const item of items) {
        const decision = approval.decisions[item.family];
        if (item.family === "play_purchases") await tx.query("insert into premium.deletion_purchase_guards (token_hash, request_id, basis, review_condition) values ($1, $2, $3, $4) on conflict (token_hash) do nothing",
          [item.data.token_hash, job.request_id, approval.guardBasis, approval.guardReviewCondition]);
        if (decision.action === "retain") await tx.query("insert into premium.privacy_retained_records (id, request_id, family, fields, basis, review_condition) values ($1, $2, $3, $4::jsonb, $5, $6) on conflict (id) do nothing",
          [hashToken(`${job.request_id}:${item.path}`), job.request_id, item.family, JSON.stringify(retainedFields(item, decision)), decision.basis, decision.reviewCondition]);
        await erase(tx, item);
      }
      // Operational records, not reviewed data: request counters (kept a day) and pending challenges.
      await tx.query("delete from premium.request_log where uid = $1", [uid]);
      await tx.query("delete from premium.deletion_challenges where account_tag = $1", [tag]);
      // The free plan's video credits, tickets, imported-link, audiobook and offline-grant records:
      // operational, never kept. Each table only if its migration is applied, so a deletion works
      // before the rewards migrations as well as after them.
      for (const [table, erase] of REWARD_ERASES) {
        const [present] = await tx.query<{ found: string | null }>("select to_regclass($1)::text as found", [table]);
        if (present?.found) await erase(tx, uid);
      }
      for (const [table, erase] of ACCOUNT_DATA_ERASES) {
        const [present] = await tx.query<{ found: string | null }>("select to_regclass($1)::text as found", [table]);
        if (present?.found) await erase(tx, uid);
      }
      if ((await inventory(tx, uid, job.email_hash)).length) throw new Error("RESIDUAL_DATA_REQUIRES_REVIEW");
      await tx.query("update premium.account_deletions set status = 'processing', stage = 'data_deleted' where account_tag = $1", [tag]);
      return { job, outcome: "delete-user" as const };
    }).catch(async error => {
      if (!(error instanceof Error) || error.message !== "RESIDUAL_DATA_REQUIRES_REVIEW") throw error;
      await review(this.deps.sql, tag, error.message);
      return { job: null, outcome: "review" as const, reason: error.message };
    });
    if (step.outcome === "review") return { status: "needs_review", reason: step.reason };
    const job = step.job!;
    if (step.outcome === "completed") return { requestId: job.request_id, status: "completed" };
    try { await admin.deleteUser(uid); }
    catch (error) {
      this.log("FIREBASE_DELETE_FAILED", { reason: error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : "unknown" });
      await this.deps.sql.query("update premium.account_deletions set reason = 'FIREBASE_DELETE_FAILED_RETRY' where account_tag = $1", [tag]);
      throw new ApiError("UNAVAILABLE", "FIREBASE_DELETE_FAILED_RETRY");
    }
    const approval = job.approval!;
    await this.deps.sql.transaction(async tx => {
      await tx.query(`update premium.account_deletions set uid = null, email_hash = null, approval = null, inventory_digest = null, status = 'completed', reason = null,
        completed_at = $2::timestamptz, basis = $3, review_condition = $4 where account_tag = $1`, [tag, iso(this.now()), approval.guardBasis, approval.guardReviewCondition]);
      if (job.email_hash) await tx.query(`insert into premium.deletion_email_guards (email_hash, request_id, status, basis, review_condition) values ($1, $2, 'completed', $3, $4)
        on conflict (email_hash) do update set request_id = excluded.request_id, status = excluded.status, basis = excluded.basis, review_condition = excluded.review_condition`,
        [job.email_hash, job.request_id, approval.guardBasis, approval.guardReviewCondition]);
    });
    this.log("ACCOUNT_DELETION_COMPLETED");
    return { requestId: job.request_id, status: "completed" };
  }

  /** Web channel, step 1: a one-time code the operator sends ONLY to the account's registered address. */
  public async supportChallenge(input: Record<string, unknown>) {
    const uid = uidOf(input), user = await this.verifiedUser(uid);
    const token = (this.deps.newSecret ?? randomSecret)(), expiresAt = this.now() + CHALLENGE_MS;
    await this.deps.sql.query(`insert into premium.deletion_challenges (account_tag, uid, email_hash, digest, expires_at) values ($1, $2, $3, $4, $5::timestamptz)
      on conflict (account_tag) do update set uid = excluded.uid, email_hash = excluded.email_hash, digest = excluded.digest, expires_at = excluded.expires_at`,
      [accountTag(uid), uid, hashEmail(user.email!), createHash("sha256").update(token).digest("hex"), iso(expiresAt)]);
    return { token, expiresAt: iso(expiresAt), notice: "CONFIDENTIAL: send only to the account's registered address; never log it or attach it to a ticket." };
  }

  /** Web channel, step 2: the code came back from that address, with the person's confirmation. */
  public async supportRequest(input: Record<string, unknown>) {
    const uid = uidOf(input);
    if (input.confirmation !== "DELETE_ACCOUNT_AND_DATA") throw new ApiError("FAILED_PRECONDITION", "USER_CONFIRMATION_REQUIRED");
    if (typeof input.verificationReference !== "string" || !input.verificationReference.trim()) throw new ApiError("FAILED_PRECONDITION", "INDEPENDENT_OWNERSHIP_VERIFICATION_REQUIRED");
    const user = await this.verifiedUser(uid);
    return this.createRequest(uid, hashEmail(user.email!), "verified-support", typeof input.proof === "string" ? input.proof.trim() : "");
  }

  private async createRequest(uid: string, emailHash: string, source: "app" | "verified-support", proof?: string) {
    return this.deps.sql.transaction(async tx => {
      await lockAccount(tx, uid);
      const tag = accountTag(uid);
      const [previous] = await tx.query<DeletionRow>("select * from premium.account_deletions where account_tag = $1", [tag]);
      if (previous) return receipt(previous);
      if (source === "verified-support") {
        const [challenge] = await tx.query<{ uid: string; email_hash: string; digest: string; expires_at: unknown }>("select * from premium.deletion_challenges where account_tag = $1", [tag]);
        try { validateChallenge(challenge ? { uid: challenge.uid, digest: challenge.digest, expiresAt: millis(challenge.expires_at) ?? 0 } : undefined, uid, proof ?? "", this.now()); }
        catch (error) { throw new ApiError("FAILED_PRECONDITION", (error as Error).message); }
        if (challenge!.email_hash !== emailHash) throw new ApiError("FAILED_PRECONDITION", "REGISTERED_EMAIL_CHANGED");
      }
      const requestId = (this.deps.newId ?? (() => crypto.randomUUID()))();
      await tx.query("insert into premium.account_deletions (account_tag, request_id, uid, email_hash, source, status, requested_at) values ($1, $2, $3, $4, $5, 'requested', $6::timestamptz)",
        [tag, requestId, uid, emailHash, source, iso(this.now())]);
      // Stops Hotmart access from returning to this e-mail, even for a Google login created later.
      await tx.query(`insert into premium.deletion_email_guards (email_hash, request_id, status) values ($1, $2, 'pending_review')
        on conflict (email_hash) do update set request_id = excluded.request_id, status = excluded.status`, [emailHash, requestId]);
      await tx.query("delete from premium.deletion_challenges where account_tag = $1", [tag]);
      this.log("ACCOUNT_DELETION_REQUESTED", { source });
      return receipt({ request_id: requestId, status: "requested" });
    });
  }

  /** The Firebase account behind a request: existing, enabled, with a verified e-mail. */
  private async verifiedUser(uid: string): Promise<AdminUser> {
    if (!this.deps.admin) throw new ApiError("UNAVAILABLE", "DELETION_NOT_CONFIGURED");
    let user: AdminUser | null;
    try { user = await this.deps.admin.lookup(uid); } catch { throw new ApiError("UNAVAILABLE", "ACCOUNT_LOOKUP_FAILED"); }
    if (!user || user.disabled || !user.email || !user.emailVerified) throw new ApiError("UNAUTHENTICATED", "VERIFIED_ACCOUNT_REQUIRED");
    return user;
  }

  private async job(sql: Sql, uid: string, forUpdate = false): Promise<DeletionRow> {
    const [row] = await sql.query<DeletionRow>(forUpdate ? "select * from premium.account_deletions where account_tag = $1 for update" : "select * from premium.account_deletions where account_tag = $1", [accountTag(uid)]);
    // A completed request no longer holds the uid; its tag (derived from the uid) still finds it.
    if (!row || (row.uid !== null && row.uid !== uid) || (row.uid === null && row.status !== "completed")) throw new ApiError("NOT_FOUND", "REQUEST_NOT_FOUND");
    return row;
  }
}

/** Every record of the account, family by family, including the purchase token (only its digest leaves). */
async function inventory(sql: Sql, uid: string, emailHash: string | null): Promise<DeletionItem[]> {
  const items: DeletionItem[] = [];
  for (const row of await sql.query("select * from premium.play_purchases where uid = $1", [uid])) items.push({ path: `play_purchases/${row.token_hash}`, family: "play_purchases", data: row });
  for (const row of await sql.query("select * from premium.accounts where uid = $1", [uid])) items.push({ path: `accounts/${accountTag(uid)}`, family: "premium_accounts", data: row });
  if (emailHash) for (const row of await sql.query("select * from premium.hotmart_buyers where email_hash = $1", [emailHash])) items.push({ path: `hotmart_buyers/${emailHash}`, family: "hotmart_buyers", data: row });
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

async function erase(sql: Sql, item: DeletionItem): Promise<void> {
  if (item.family === "play_purchases") await sql.query("delete from premium.play_purchases where token_hash = $1", [item.data.token_hash]);
  else if (item.family === "premium_accounts") await sql.query("delete from premium.accounts where uid = $1", [item.data.uid]);
  else await sql.query("delete from premium.hotmart_buyers where email_hash = $1", [item.data.email_hash]);
}

async function review(sql: Sql, tag: string, reason: string): Promise<void> {
  await sql.query("update premium.account_deletions set status = 'needs_review', reason = $2 where account_tag = $1", [tag, reason]);
}

const receipt = (row: { request_id: string; status: string }) => ({ requestId: row.request_id, status: row.status, decisionsRequired: row.status === "requested", contact: SUPPORT_CONTACT });

function uidOf(input: Record<string, unknown>): string {
  if (typeof input.uid !== "string" || !input.uid || input.uid.length > 128) throw new ApiError("INVALID_ARGUMENT", "UID_REQUIRED");
  return input.uid;
}

function randomSecret(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
