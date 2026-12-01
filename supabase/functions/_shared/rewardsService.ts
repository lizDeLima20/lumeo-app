import { Buffer } from "node:buffer";
import { createHash, createVerify, randomBytes } from "node:crypto";
import { accountTag } from "./entitlement.ts";
import { bearer, type FirebaseUser, type TokenVerifier } from "./firebaseToken.ts";
import { assertWritable, deletionPending } from "./guards.ts";
import { ApiError, body, consoleLog, failure, json, route, type Log } from "./http.ts";
import { iso, lockAccount, millis, type Sql } from "./sql.ts";

/**
 * The free plan's rewarded videos, per Lumeo account (Firebase sign-in), on Supabase. The app asks;
 * this decides. A video counts only when Google's signed server-side verification (SSV) for it
 * arrives here: the app's own "earned" is never trusted.
 *
 *  - One video gives 2 downloads of books, comics or manga from the person's own Google Drive folders
 *    (DOWNLOADS_PER_VIDEO). Only the person's own folders: the Explore catalogue never asks.
 *  - One video gives one Google Drive link; at most MONTHLY_LINK_LIMIT links per 30 days (a rolling
 *    window: the oldest link frees its place 30 days after it was charged), every format together. A link already imported by the account, on any device,
 *    is never charged again.
 *  - Files imported from the device: no limit, alternating - the 1st, 3rd, 5th... import needs a
 *    video, the ones between are free. Only finished imports count; a video watched for an import
 *    that then fails stays as a release for the next try. The file never leaves the phone: the
 *    server only sees a random id per import. A free turn can be taken offline: while online the
 *    phone is given a single-use grant for it (/offline-grant), which keeps that turn for the phone
 *    - another device's next import needs a video - and is redeemed once back online.
 *  - Audiobook chapters from the person's own Drive folders: the first AUDIO_CHAPTERS_FREE distinct
 *    chapters are free, then one video releases AUDIO_CHAPTERS_PER_VIDEO more. The balance is the
 *    account's, so what is left carries on into the next folder; a chapter already released (going
 *    back, hearing it again, on another device) is never charged again. MP3s from the phone never count.
 *  - Premium has none of these rules. A download or import that fails gives its credit back.
 *
 * POST /rewards/status | /start | /confirm | /reserve | /commit | /release (the app, signed in)
 * POST /rewards/offline-grant | /offline-redeem | /offline-release (the app, signed in)
 * GET  /rewards/ssv (Google's callback, checked by signature: no sign-in, no secret)
 */
export type RewardKind = "download" | "link" | "local" | "audio";
export const DOWNLOADS_PER_VIDEO = 2;
/** Audiobook chapters an account plays without a video, and how many more one video releases. */
export const AUDIO_CHAPTERS_FREE = 3, AUDIO_CHAPTERS_PER_VIDEO = 3;
export const MONTHLY_LINK_LIMIT = 10;
/** A download or import that never reports back gives its credit back after this long. */
export const HOLD_MS = 2 * 3_600_000;
/** A device import is one at a time: one left behind (app closed midway) frees the turn after this long. */
export const LOCAL_HOLD_MS = 15 * 60_000;
/** A video started and never confirmed by Google is forgotten after this long. */
export const TICKET_MS = 3_600_000;
/** Videos an account may start per hour: far more than anyone watches, too few to farm. */
export const STARTS_PER_HOUR = 30;
const HOUR = 3_600_000;

/** The link quota's window: the links charged in the last 30 days count. */
export const LINK_QUOTA_WINDOW_MS = 30 * 24 * HOUR;
/** An offline grant may be used for this long after it is given... */
export const OFFLINE_GRANT_USE_MS = 3 * 24 * HOUR;
/** ...and redeemed (the phone back online) until this long after that. Until then it keeps its turn;
 *  one never redeemed gives it back. */
export const OFFLINE_GRANT_REDEEM_MS = 14 * 24 * HOUR;
/** AdMob's own test publisher: its units never credit anything. */
const GOOGLE_TEST_PUBLISHER = "3940256099942544";
/** A rewarded ad unit id as AdMob shows it: ca-app-pub-<16 digits>/<10 digits>. */
export function validAdUnit(value: string | undefined): boolean {
  return /^ca-app-pub-\d{16}\/\d{10}$/.test(value ?? "") && !value!.startsWith(`ca-app-pub-${GOOGLE_TEST_PUBLISHER}/`);
}
/** Whether a callback's ad_unit is the configured unit (AdMob sends its last part, or the whole id). */
export function sameAdUnit(configured: string, reported: string): boolean {
  return Boolean(reported) && (reported === configured || reported === configured.slice(configured.indexOf("/") + 1));
}

/** A Google Drive folder or file id, as the app sends it: kept only as a hash. */
export function linkKey(folderId: string): string { return createHash("sha256").update(`lumeo-link:${folderId}`).digest("hex"); }
/** An audiobook chapter: its Drive file, kept only as a hash. */
export function audioChapterKey(fileId: string): string { return createHash("sha256").update(`lumeo-audio-chapter:${fileId}`).digest("hex"); }
/**
 * A newer app sends "~" and the same SHA-256 (made on the phone), so the Drive id never leaves the
 * device; older apps send the id and it is hashed here. Both give the same key: nothing is charged twice.
 * The "~" form is refused by servers older than this one (INVALID_ARGUMENT), never mis-keyed.
 */
const PREHASHED = /^~([0-9a-f]{64})$/;
export function linkKeyOf(value: string): string { return PREHASHED.exec(value)?.[1] ?? linkKey(value); }
export function audioChapterKeyOf(value: string): string { return PREHASHED.exec(value)?.[1] ?? audioChapterKey(value); }

export interface AdStatus {
  premium: boolean; downloadCredits: number; linkCredits: number; linksUsed: number; linkLimit: number; linksLeft: number;
  /** When one more link fits again (ISO): the oldest link of the 30-day window leaves it then. */
  linksRenewAt?: string | null;
  /** Device imports: finished so far, a video's release not used yet, and whether the next one is free. */
  localImports: number; localCredits: number; localNextFree: boolean;
  /** Audiobook chapters released so far, free ones still left, and releases from videos not used yet. */
  audioChaptersUnlocked: number; audioChaptersFreeLeft: number; audioCredits: number; audioChaptersFree: number; audioChaptersPerVideo: number;
  ok?: boolean; reason?: "NO_CREDIT" | "LIMIT" | "BUSY" | null; free?: boolean;
}

/** Google's public keys for SSV signatures, by key id (https://www.gstatic.com/admob/reward/verifier-keys.json). */
export interface RewardKeys { get(refresh?: boolean): Promise<ReadonlyMap<string, string>> }

export class HttpRewardKeys implements RewardKeys {
  private cache: { at: number; keys: Map<string, string> } | null = null;
  public constructor(private readonly url = "https://www.gstatic.com/admob/reward/verifier-keys.json", private readonly now: () => number = Date.now) {}
  public async get(refresh = false): Promise<ReadonlyMap<string, string>> {
    if (this.cache && !refresh && this.now() - this.cache.at < 24 * HOUR) return this.cache.keys;
    const response = await fetch(this.url);
    if (!response.ok) throw new ApiError("UNAVAILABLE", "SSV_KEYS");
    const data = await response.json() as { keys?: Array<{ keyId?: number | string; pem?: string }> };
    const keys = new Map<string, string>();
    for (const key of data.keys ?? []) if (key.keyId !== undefined && key.pem) keys.set(String(key.keyId), key.pem);
    this.cache = { at: this.now(), keys };
    return keys;
  }
}

/** AdMob's callback, after its signature checked out: the fields used. */
export interface VerifiedReward { transactionId: string; ticket: string; userId: string; adUnit: string }

/**
 * Checks the signature Google puts on a rewarded video's callback: ECDSA (SHA-256) over the query
 * string up to, and excluding, "&signature=" (signature and key_id are always last). Null when
 * anything does not check out.
 */
export function verifyRewardCallback(rawQuery: string, keys: ReadonlyMap<string, string>): VerifiedReward | null {
  return signedByGoogle(rawQuery, keys) ? rewardOf(rawQuery) : null;
}

/** Whether the query carries a valid signature by one of Google's keys. */
export function signedByGoogle(rawQuery: string, keys: ReadonlyMap<string, string>): boolean {
  const query = rawQuery.startsWith("?") ? rawQuery.slice(1) : rawQuery;
  const at = query.indexOf("&signature="); if (at < 0) return false;
  const signed = query.slice(0, at), params = new URLSearchParams(query);
  const signature = params.get("signature"), keyId = params.get("key_id"), pem = keyId ? keys.get(keyId) : undefined;
  if (!signature || !pem) return false;
  try {
    const verifier = createVerify("SHA256"); verifier.update(signed);
    return verifier.verify(pem, Buffer.from(signature.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
  } catch { return false; }
}

/** The fields of a signed callback; null for one that names no video (AdMob's "Verify URL" test). */
function rewardOf(rawQuery: string): VerifiedReward | null {
  const params = new URLSearchParams(rawQuery.startsWith("?") ? rawQuery.slice(1) : rawQuery);
  const transactionId = params.get("transaction_id"), ticket = params.get("custom_data"), userId = params.get("user_id");
  if (!transactionId || !ticket || !userId) return null;
  return { transactionId, ticket, userId, adUnit: params.get("ad_unit") ?? "" };
}

export interface RewardsDeps {
  sql: Sql; auth: TokenVerifier; keys: RewardKeys;
  /** Whether the account has Premium now (the Premium service's own answer). */
  premium: (user: FirebaseUser) => Promise<boolean>;
  /** The rewarded ad unit ("ca-app-pub-…/1234567890"). Callbacks for any other unit, or naming none, are
   *  refused; without a valid one configured no video starts and nothing is ever credited. */
  adUnit?: string;
  now?: () => number; log?: Log;
}

export function rewardsHandler(deps: RewardsDeps): (request: Request) => Promise<Response> {
  const service = new RewardsService(deps), log = deps.log ?? consoleLog;
  return async request => {
    try {
      const path = route(request, "rewards");
      if (path === "/ssv") {
        if (request.method !== "GET") return json({ error: { status: "INVALID_ARGUMENT", message: "GET_ONLY" } }, 405);
        return json(await service.callback(new URL(request.url).search));
      }
      if (request.method !== "POST") return json({ error: { status: "INVALID_ARGUMENT", message: "POST_ONLY" } }, 405);
      const user = await deps.auth.verify(bearer(request)), input = await body(request, 2048);
      switch (path) {
        case "/status": return json(await service.status(user));
        case "/start": return json(await service.start(user, kindOf(input.kind)));
        case "/confirm": return json(await service.confirm(user, text(input.ticket, /^[a-f0-9]{64}$/, "TICKET")));
        case "/reserve": return json(await service.reserve(user, kindOf(input.kind), holdId(input.id)));
        case "/commit": return json(await service.commit(user, holdId(input.id)));
        case "/release": return json(await service.release(user, holdId(input.id)));
        case "/offline-grant": return json(await service.offlineGrant(user));
        case "/offline-redeem": return json(await service.redeemGrant(user, text(input.grant, /^[a-f0-9]{64}$/, "GRANT"), holdId(input.id)));
        case "/offline-release": return json(await service.releaseGrant(user, text(input.grant, /^[a-f0-9]{64}$/, "GRANT")));
        default: throw new ApiError("NOT_FOUND", "UNKNOWN_ROUTE");
      }
    } catch (error) { return failure(error, log); }
  };
}

function kindOf(value: unknown): RewardKind {
  if (value === "download" || value === "link" || value === "local" || value === "audio") return value;
  throw new ApiError("INVALID_ARGUMENT", "KIND");
}
function text(value: unknown, pattern: RegExp, name: string): string {
  if (typeof value === "string" && pattern.test(value)) return value;
  throw new ApiError("INVALID_ARGUMENT", name);
}
/** A download's id (a UUID the app makes), a link's ("link:" and its Google Drive folder id), a device
 *  import's ("local:" and a UUID) or an audiobook's ("audio:" and the Drive folder of its chapters). */
function holdId(value: unknown): string { return text(value, /^(link:(?:~[0-9a-f]{64}|[A-Za-z0-9_-]{10,200})|audio:(?:~[0-9a-f]{64}|[A-Za-z0-9_-]{10,200})|local:[A-Za-z0-9-]{8,64}|[A-Za-z0-9-]{8,64})$/, "ID"); }
const kindOfId = (id: string): RewardKind => id.startsWith("link:") ? "link" : id.startsWith("local:") ? "local" : id.startsWith("audio:") ? "audio" : "download";

interface CreditsRow { download_credits: number; link_credits: number; local_credits: number; local_done: number; audio_credits: number }

export class RewardsService {
  private readonly now: () => number;
  private readonly log: Log;
  public constructor(private readonly deps: RewardsDeps) { this.now = deps.now ?? Date.now; this.log = deps.log ?? consoleLog; }

  public async status(user: FirebaseUser): Promise<AdStatus> {
    if (await this.deps.premium(user)) return premiumStatus();
    return this.deps.sql.transaction(async sql => { await lockAccount(sql, user.uid); await this.sweep(sql, user.uid); return this.read(sql, user.uid); });
  }

  /** A video the person chose to watch: a ticket Google's callback will name. */
  public async start(user: FirebaseUser, kind: RewardKind): Promise<AdStatus & { ticket?: string; userTag?: string }> {
    if (await this.deps.premium(user)) return premiumStatus();
    // No valid rewarded unit configured: no callback could ever credit, so no one watches for nothing.
    if (!validAdUnit(this.deps.adUnit)) { this.log("REWARD_NOT_CONFIGURED", { reason: "AD_UNIT" }); throw new ApiError("FAILED_PRECONDITION", "REWARDS_NOT_CONFIGURED"); }
    return this.deps.sql.transaction(async sql => {
      await lockAccount(sql, user.uid); await assertWritable(sql, user.uid); await this.sweep(sql, user.uid);
      const status = await this.read(sql, user.uid);
      // A video for a link only while one more link still fits in the 30-day window.
      if (kind === "link" && status.linksUsed + status.linkCredits >= MONTHLY_LINK_LIMIT) throw new ApiError("RESOURCE_EXHAUSTED", "MONTHLY_LINK_LIMIT");
      const now = this.now();
      const [started] = await sql.query<{ count: number }>("select count(*)::int as count from premium.reward_tickets where uid = $1 and created_at > $2", [user.uid, iso(now - HOUR)]);
      if ((started?.count ?? 0) >= STARTS_PER_HOUR) throw new ApiError("RESOURCE_EXHAUSTED", "TOO_MANY_VIDEOS");
      const ticket = randomBytes(32).toString("hex");
      await sql.query("insert into premium.reward_tickets (ticket, uid, kind, created_at, expires_at) values ($1, $2, $3, $4, $5)", [ticket, user.uid, kind, iso(now), iso(now + TICKET_MS)]);
      this.log("REWARD_STARTED", { kind });
      return { ...status, ticket, userTag: accountTag(user.uid) };
    });
  }

  /** Whether Google's callback for this ticket arrived (the app asks a few times after the video). */
  public async confirm(user: FirebaseUser, ticket: string): Promise<{ credited: boolean }> {
    const [row] = await this.deps.sql.query<{ uid: string; credited_at: unknown }>("select uid, credited_at from premium.reward_tickets where ticket = $1", [ticket]);
    if (!row || row.uid !== user.uid) throw new ApiError("NOT_FOUND", "TICKET");
    return { credited: millis(row.credited_at) !== null };
  }

  /** Takes one credit for a download or import about to start. The same id never takes two. */
  public async reserve(user: FirebaseUser, kind: RewardKind, id: string): Promise<AdStatus> {
    if (await this.deps.premium(user)) return { ...premiumStatus(), ok: true };
    if (kindOfId(id) !== kind) throw new ApiError("INVALID_ARGUMENT", "ID");
    return this.deps.sql.transaction(async sql => {
      await lockAccount(sql, user.uid); await assertWritable(sql, user.uid); await this.sweep(sql, user.uid);
      const now = this.now(), credits = await this.credits(sql, user.uid);
      if (kind === "local") {
        if ((await sql.query("select 1 from premium.reward_local_holds where hold_id = $1 and uid = $2", [id, user.uid])).length) return { ...await this.read(sql, user.uid), ok: true };
        // One device import at a time per account: choosing several files at once, or two devices
        // together, cannot make two of them free in a row. Whose turn it is depends only on finished ones.
        if (await this.localHeld(sql, user.uid)) return { ...await this.read(sql, user.uid), ok: false, reason: "BUSY" };
        // A free turn kept by a phone's offline grant counts as taken: the next one here is paid.
        const paid = (credits.local_done + await this.grantsOut(sql, user.uid)) % 2 === 0;
        if (paid && credits.local_credits < 1) return { ...await this.read(sql, user.uid), ok: false, reason: "NO_CREDIT" };
        if (paid) await sql.query("update premium.reward_credits set local_credits = local_credits - 1, updated_at = $2 where uid = $1", [user.uid, iso(now)]);
        await sql.query("insert into premium.reward_local_holds (hold_id, uid, paid, expires_at, created_at) values ($1, $2, $3, $4, $5)", [id, user.uid, paid, iso(now + LOCAL_HOLD_MS), iso(now)]);
        return { ...await this.read(sql, user.uid), ok: true, free: !paid };
      }
      if (kind === "download") {
        if ((await sql.query("select 1 from premium.reward_download_holds where hold_id = $1 and uid = $2", [id, user.uid])).length) return { ...await this.read(sql, user.uid), ok: true };
        if (credits.download_credits < 1) return { ...await this.read(sql, user.uid), ok: false, reason: "NO_CREDIT" };
        await sql.query("update premium.reward_credits set download_credits = download_credits - 1, updated_at = $2 where uid = $1", [user.uid, iso(now)]);
        await sql.query("insert into premium.reward_download_holds (hold_id, uid, expires_at, created_at) values ($1, $2, $3, $4)", [id, user.uid, iso(now + HOLD_MS), iso(now)]);
        return { ...await this.read(sql, user.uid), ok: true };
      }
      if (kind === "audio") {
        const book = audioChapterKeyOf(id.slice(6));
        const [opened] = await sql.query<{ state: string }>("select state from premium.reward_audio_chapters where uid = $1 and chapter_key = $2", [user.uid, book]);
        // Released before (here or on another device, going back or hearing it again), or being released now: never charged twice.
        if (opened) return { ...await this.read(sql, user.uid), ok: true, free: opened.state === "committed" };
        const paid = await this.audioChapters(sql, user.uid) >= AUDIO_CHAPTERS_FREE;
        if (paid && credits.audio_credits < 1) return { ...await this.read(sql, user.uid), ok: false, reason: "NO_CREDIT" };
        if (paid) await sql.query("update premium.reward_credits set audio_credits = audio_credits - 1, updated_at = $2 where uid = $1", [user.uid, iso(now)]);
        await sql.query("insert into premium.reward_audio_chapters (uid, chapter_key, state, paid, expires_at, created_at) values ($1, $2, 'held', $3, $4, $5)", [user.uid, book, paid, iso(now + HOLD_MS), iso(now)]);
        return { ...await this.read(sql, user.uid), ok: true };
      }
      const key = linkKeyOf(id.slice(5));
      const [known] = await sql.query<{ state: string }>("select state from premium.reward_links where uid = $1 and link_key = $2", [user.uid, key]);
      // Imported before (here or on another device), or being imported right now: no second charge.
      if (known) return { ...await this.read(sql, user.uid), ok: true, free: known.state === "committed" };
      const used = await this.linksUsed(sql, user.uid);
      if (used >= MONTHLY_LINK_LIMIT) return { ...await this.read(sql, user.uid), ok: false, reason: "LIMIT" };
      if (credits.link_credits < 1) return { ...await this.read(sql, user.uid), ok: false, reason: "NO_CREDIT" };
      await sql.query("update premium.reward_credits set link_credits = link_credits - 1, updated_at = $2 where uid = $1", [user.uid, iso(now)]);
      await sql.query("insert into premium.reward_links (uid, link_key, charged_at, state, expires_at, created_at) values ($1, $2, $3, 'held', $4, $5)", [user.uid, key, iso(now), iso(now + HOLD_MS), iso(now)]);
      return { ...await this.read(sql, user.uid), ok: true };
    });
  }

  /** It worked: the credit is spent (a link stays the account's for good). Repeating it changes nothing. */
  public async commit(user: FirebaseUser, id: string): Promise<{ ok: true }> {
    await this.deps.sql.transaction(async sql => {
      await lockAccount(sql, user.uid);
      if (id.startsWith("link:")) await sql.query("update premium.reward_links set state = 'committed', expires_at = null where uid = $1 and link_key = $2 and state = 'held'", [user.uid, linkKeyOf(id.slice(5))]);
      else if (id.startsWith("audio:")) await sql.query("update premium.reward_audio_chapters set state = 'committed', expires_at = null where uid = $1 and chapter_key = $2 and state = 'held'", [user.uid, audioChapterKeyOf(id.slice(6))]);
      else if (id.startsWith("local:")) {
        const done = await sql.query("delete from premium.reward_local_holds where hold_id = $1 and uid = $2 returning 1", [id, user.uid]);
        if (done.length) await sql.query(`insert into premium.reward_credits (uid, local_done, updated_at) values ($1, 1, $2)
          on conflict (uid) do update set local_done = premium.reward_credits.local_done + 1, updated_at = excluded.updated_at`, [user.uid, iso(this.now())]);
      } else await sql.query("delete from premium.reward_download_holds where hold_id = $1 and uid = $2", [id, user.uid]);
    });
    return { ok: true };
  }

  /** It failed or was abandoned: the credit comes back and the link leaves the quota. Repeating it changes nothing. */
  public async release(user: FirebaseUser, id: string): Promise<{ ok: true }> {
    await this.deps.sql.transaction(async sql => {
      await lockAccount(sql, user.uid);
      if (id.startsWith("link:")) {
        const gone = await sql.query("delete from premium.reward_links where uid = $1 and link_key = $2 and state = 'held' returning 1", [user.uid, linkKeyOf(id.slice(5))]);
        if (gone.length) await this.give(sql, user.uid, 0, 1);
      } else if (id.startsWith("audio:")) {
        const [gone] = await sql.query<{ paid: boolean }>("delete from premium.reward_audio_chapters where uid = $1 and chapter_key = $2 and state = 'held' returning paid", [user.uid, audioChapterKeyOf(id.slice(6))]);
        if (gone?.paid) await this.give(sql, user.uid, 0, 0, 0, 1);
      } else if (id.startsWith("local:")) {
        // The video watched for it stays: the next try is released without another one.
        const [gone] = await sql.query<{ paid: boolean }>("delete from premium.reward_local_holds where hold_id = $1 and uid = $2 returning paid", [id, user.uid]);
        if (gone?.paid) await this.give(sql, user.uid, 0, 0, 1);
      } else {
        const gone = await sql.query("delete from premium.reward_download_holds where hold_id = $1 and uid = $2 returning 1", [id, user.uid]);
        if (gone.length) await this.give(sql, user.uid, 1, 0);
      }
    });
    return { ok: true };
  }

  /**
   * Google's server-side verification. Answered 200 whenever the signature is Google's (AdMob
   * retries anything else), whether or not it credits: a repeated callback, an expired ticket or
   * one for another account credits nothing.
   */
  public async callback(search: string): Promise<{ ok: boolean; credited: boolean }> {
    // A key Google rotated in since the cache was filled is fetched once more.
    if (!signedByGoogle(search, await this.deps.keys.get()) && !signedByGoogle(search, await this.deps.keys.get(true))) throw new ApiError("PERMISSION_DENIED", "SSV_SIGNATURE");
    const verified = rewardOf(search);
    // Google's own test of the URL (AdMob console, "Verify URL") names no video: answered, nothing credited.
    if (!verified) { this.log("REWARD_SSV_REFUSED", { reason: "NO_VIDEO" }); return { ok: true, credited: false }; }
    // Only the configured rewarded unit credits: none configured, a test unit, or a callback naming no unit or another one - nothing.
    if (!validAdUnit(this.deps.adUnit)) { this.log("REWARD_SSV_REFUSED", { reason: "AD_UNIT_NOT_CONFIGURED" }); return { ok: true, credited: false }; }
    if (!sameAdUnit(this.deps.adUnit!, verified.adUnit)) { this.log("REWARD_SSV_REFUSED", { reason: verified.adUnit ? "AD_UNIT" : "AD_UNIT_MISSING" }); return { ok: true, credited: false }; }
    const [ticket] = await this.deps.sql.query<{ uid: string }>("select uid from premium.reward_tickets where ticket = $1", [verified.ticket]);
    if (!ticket) { this.log("REWARD_SSV_REFUSED", { reason: "UNKNOWN_TICKET" }); return { ok: true, credited: false }; }
    return this.deps.sql.transaction(async sql => {
      await lockAccount(sql, ticket.uid);
      const [row] = await sql.query<{ uid: string; kind: RewardKind; expires_at: unknown; credited_at: unknown; transaction_id: string | null }>(
        "select uid, kind, expires_at, credited_at, transaction_id from premium.reward_tickets where ticket = $1 for update", [verified.ticket]);
      const reason = !row ? "UNKNOWN_TICKET" : millis(row.credited_at) !== null ? "ALREADY_CREDITED" : accountTag(row.uid) !== verified.userId ? "WRONG_ACCOUNT"
        : (millis(row.expires_at) ?? 0) <= this.now() ? "EXPIRED" : await deletionPending(sql, row.uid) ? "DELETION_PENDING"
        : (await sql.query("select 1 from premium.reward_tickets where transaction_id = $1", [verified.transactionId])).length ? "TRANSACTION_USED" : null;
      if (reason) { this.log("REWARD_SSV_REFUSED", { reason }); return { ok: true, credited: false }; }
      await sql.query("update premium.reward_tickets set credited_at = $2, transaction_id = $3 where ticket = $1", [verified.ticket, iso(this.now()), verified.transactionId]);
      if (row!.kind === "download") await this.give(sql, row!.uid, DOWNLOADS_PER_VIDEO, 0);
      else if (row!.kind === "local") await this.give(sql, row!.uid, 0, 0, 1);
      else if (row!.kind === "audio") await this.give(sql, row!.uid, 0, 0, 0, AUDIO_CHAPTERS_PER_VIDEO);
      else await this.give(sql, row!.uid, 0, 1);
      this.log("REWARD_CREDITED", { kind: row!.kind });
      return { ok: true, credited: true };
    });
  }

  /** Holds nobody finished come back: closing the app midway costs nothing, and gains nothing. */
  private async sweep(sql: Sql, uid: string): Promise<void> {
    const now = iso(this.now());
    const links = await sql.query("delete from premium.reward_links where uid = $1 and state = 'held' and expires_at <= $2 returning 1", [uid, now]);
    const downloads = await sql.query("delete from premium.reward_download_holds where uid = $1 and expires_at <= $2 returning 1", [uid, now]);
    const locals = await sql.query<{ paid: boolean }>("delete from premium.reward_local_holds where uid = $1 and expires_at <= $2 returning paid", [uid, now]);
    const localPaid = locals.filter(row => row.paid).length;
    const books = await sql.query<{ paid: boolean }>("delete from premium.reward_audio_chapters where uid = $1 and state = 'held' and expires_at <= $2 returning paid", [uid, now]);
    const audioPaid = books.filter(row => row.paid).length;
    // A grant never redeemed in time gives its free turn back to the account.
    await sql.query("delete from premium.reward_local_grants where uid = $1 and state = 'issued' and redeem_by <= $2", [uid, now]);
    if (links.length || downloads.length || localPaid || audioPaid) await this.give(sql, uid, downloads.length, links.length, localPaid, audioPaid);
  }
  private async give(sql: Sql, uid: string, downloads: number, links: number, locals = 0, audio = 0): Promise<void> {
    await sql.query(`insert into premium.reward_credits (uid, download_credits, link_credits, local_credits, audio_credits, updated_at) values ($1, $2, $3, $4, $5, $6)
      on conflict (uid) do update set download_credits = premium.reward_credits.download_credits + excluded.download_credits,
        link_credits = premium.reward_credits.link_credits + excluded.link_credits,
        local_credits = premium.reward_credits.local_credits + excluded.local_credits,
        audio_credits = premium.reward_credits.audio_credits + excluded.audio_credits, updated_at = excluded.updated_at`, [uid, downloads, links, locals, audio, iso(this.now())]);
  }
  /** Audiobook chapters the account released (or is releasing): the first AUDIO_CHAPTERS_FREE were free. */
  private async audioChapters(sql: Sql, uid: string): Promise<number> {
    const [row] = await sql.query<{ count: number }>("select count(*)::int as count from premium.reward_audio_chapters where uid = $1", [uid]);
    return row?.count ?? 0;
  }
  /** Offline grants given and not redeemed yet: each keeps one free turn for its phone. */
  private async grantsOut(sql: Sql, uid: string): Promise<number> {
    const [row] = await sql.query<{ count: number }>("select count(*)::int as count from premium.reward_local_grants where uid = $1 and state = 'issued'", [uid]);
    return row?.count ?? 0;
  }
  private async localHeld(sql: Sql, uid: string): Promise<number> {
    const [row] = await sql.query<{ count: number }>("select count(*)::int as count from premium.reward_local_holds where uid = $1", [uid]);
    return row?.count ?? 0;
  }
  private async credits(sql: Sql, uid: string): Promise<CreditsRow> {
    const [row] = await sql.query<CreditsRow>("select download_credits, link_credits, local_credits, local_done, audio_credits from premium.reward_credits where uid = $1", [uid]);
    return row ?? { download_credits: 0, link_credits: 0, local_credits: 0, local_done: 0, audio_credits: 0 };
  }
  private async linksUsed(sql: Sql, uid: string): Promise<number> {
    const [row] = await sql.query<{ count: number }>("select count(*)::int as count from premium.reward_links where uid = $1 and charged_at > $2", [uid, iso(this.now() - LINK_QUOTA_WINDOW_MS)]);
    return row?.count ?? 0;
  }
  private async read(sql: Sql, uid: string): Promise<AdStatus> {
    const credits = await this.credits(sql, uid), used = await this.linksUsed(sql, uid), held = await this.localHeld(sql, uid);
    const grants = await this.grantsOut(sql, uid), books = await this.audioChapters(sql, uid);
    // When the oldest link of the window leaves it: one more link fits again from then on.
    const [oldest] = await sql.query<{ at: unknown }>("select min(charged_at) as at from premium.reward_links where uid = $1 and charged_at > $2", [uid, iso(this.now() - LINK_QUOTA_WINDOW_MS)]);
    const first = millis(oldest?.at), linksRenewAt = used && first !== null ? iso(first + LINK_QUOTA_WINDOW_MS) : null;
    return { premium: false, downloadCredits: credits.download_credits, linkCredits: credits.link_credits, linksUsed: used, linkLimit: MONTHLY_LINK_LIMIT, linksLeft: Math.max(0, MONTHLY_LINK_LIMIT - used), linksRenewAt,
      localImports: credits.local_done, localCredits: credits.local_credits, localNextFree: (credits.local_done + grants) % 2 === 1 && held === 0,
      audioChaptersUnlocked: books, audioChaptersFreeLeft: Math.max(0, AUDIO_CHAPTERS_FREE - books), audioCredits: credits.audio_credits, audioChaptersFree: AUDIO_CHAPTERS_FREE, audioChaptersPerVideo: AUDIO_CHAPTERS_PER_VIDEO };
  }

  /**
   * The phone asks, while online, for the right to its next device import offline. Given only when
   * that import is the free one and no other grant is out: it keeps that turn for this phone (an
   * import anywhere else now needs a video), so the alternation holds across devices.
   */
  public async offlineGrant(user: FirebaseUser): Promise<{ grant: string | null; useBy: string | null; userTag?: string; premium?: boolean; reason?: string }> {
    if (await this.deps.premium(user)) return { grant: null, useBy: null, premium: true };
    return this.deps.sql.transaction(async sql => {
      await lockAccount(sql, user.uid); await assertWritable(sql, user.uid); await this.sweep(sql, user.uid);
      if (await this.grantsOut(sql, user.uid)) return { grant: null, useBy: null, reason: "GRANT_OUT" };
      const credits = await this.credits(sql, user.uid);
      if (credits.local_done % 2 !== 1 || await this.localHeld(sql, user.uid)) return { grant: null, useBy: null, reason: "NOT_FREE" };
      const now = this.now(), grant = randomBytes(32).toString("hex"), useBy = now + OFFLINE_GRANT_USE_MS;
      await sql.query("insert into premium.reward_local_grants (grant_id, uid, state, issued_at, use_by, redeem_by) values ($1, $2, 'issued', $3, $4, $5)",
        [grant, user.uid, iso(now), iso(useBy), iso(useBy + OFFLINE_GRANT_REDEEM_MS)]);
      this.log("REWARD_GRANT_ISSUED", {});
      return { grant, useBy: iso(useBy), userTag: accountTag(user.uid) };
    });
  }

  /** The phone imported a file with its grant (offline or not): counted once, by this account only. */
  public async redeemGrant(user: FirebaseUser, grant: string, id: string): Promise<{ ok: boolean; already?: boolean; reason?: string }> {
    if (kindOfId(id) !== "local") throw new ApiError("INVALID_ARGUMENT", "ID");
    return this.deps.sql.transaction(async sql => {
      await lockAccount(sql, user.uid);
      const [row] = await sql.query<{ uid: string; state: string; redeem_by: unknown }>("select uid, state, redeem_by from premium.reward_local_grants where grant_id = $1 for update", [grant]);
      if (!row || row.uid !== user.uid) { this.log("REWARD_GRANT_REFUSED", { reason: "UNKNOWN_GRANT" }); return { ok: false, reason: "UNKNOWN_GRANT" }; }
      if (row.state === "redeemed") return { ok: true, already: true };
      if ((millis(row.redeem_by) ?? 0) <= this.now()) { this.log("REWARD_GRANT_REFUSED", { reason: "EXPIRED" }); return { ok: false, reason: "EXPIRED" }; }
      await sql.query("update premium.reward_local_grants set state = 'redeemed', redeemed_at = $2, hold_id = $3 where grant_id = $1", [grant, iso(this.now()), id]);
      await sql.query(`insert into premium.reward_credits (uid, local_done, updated_at) values ($1, 1, $2)
        on conflict (uid) do update set local_done = premium.reward_credits.local_done + 1, updated_at = excluded.updated_at`, [user.uid, iso(this.now())]);
      this.log("REWARD_GRANT_REDEEMED", {});
      return { ok: true };
    });
  }

  /** A grant the phone did not use (it expired there): its free turn goes back to the account. */
  public async releaseGrant(user: FirebaseUser, grant: string): Promise<{ ok: true }> {
    await this.deps.sql.transaction(async sql => {
      await lockAccount(sql, user.uid);
      await sql.query("delete from premium.reward_local_grants where grant_id = $1 and uid = $2 and state = 'issued'", [grant, user.uid]);
    });
    return { ok: true };
  }
}

function premiumStatus(): AdStatus {
  return { premium: true, downloadCredits: 0, linkCredits: 0, linksUsed: 0, linkLimit: MONTHLY_LINK_LIMIT, linksLeft: MONTHLY_LINK_LIMIT, localImports: 0, localCredits: 0, localNextFree: true,
    audioChaptersUnlocked: 0, audioChaptersFreeLeft: AUDIO_CHAPTERS_FREE, audioCredits: 0, audioChaptersFree: AUDIO_CHAPTERS_FREE, audioChaptersPerVideo: AUDIO_CHAPTERS_PER_VIDEO };
}
