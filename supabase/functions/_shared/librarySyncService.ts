// The account's library in sync (supabase/functions/library): metadata only, keyed by the Firebase
// uid, latest change wins. Files never pass through here. See docs/LUMEO_WEB.md, step 2.
import type { FirebaseUser, TokenVerifier } from "./firebaseToken.ts";
import { bearer } from "./firebaseToken.ts";
import { hashEmail } from "./entitlement.ts";
import { ApiError, body, consoleLog, failure, json, route, type Log } from "./http.ts";
import type { Sql } from "./sql.ts";

export const SYNC_KINDS = ["book", "shelf", "progress", "bookmark", "highlight", "annotation", "review", "driveSource", "preference"] as const;
export type SyncKind = typeof SYNC_KINDS[number];
export interface SyncItem { kind: SyncKind; id: string; payload: unknown; updatedAt: number; deleted: boolean }

export const PUSH_LIMIT = 200, PULL_LIMIT = 500, PAYLOAD_BYTES = 32_768, REQUESTS_PER_MINUTE = 60;
/** A device clock far in the future would win every conflict forever: changes are capped to now + 1 day. */
export const FUTURE_SLACK_MS = 86_400_000;

export interface LibraryDeps { sql: Sql; auth: TokenVerifier; now?: () => number; log?: Log }
type Query = Pick<Sql, "query">;

function item(value: unknown, now: number): SyncItem {
  const raw = (value ?? {}) as Record<string, unknown>;
  const kind = raw.kind;
  if (typeof kind !== "string" || !(SYNC_KINDS as readonly string[]).includes(kind)) throw new ApiError("INVALID_ARGUMENT", "KIND");
  if (typeof raw.id !== "string" || !raw.id || raw.id.length > 200) throw new ApiError("INVALID_ARGUMENT", "ID");
  const updatedAt = Number(raw.updatedAt);
  if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0) throw new ApiError("INVALID_ARGUMENT", "UPDATED_AT");
  const deleted = raw.deleted === true;
  if (!deleted && (raw.payload === null || typeof raw.payload !== "object")) throw new ApiError("INVALID_ARGUMENT", "PAYLOAD");
  if (!deleted && new TextEncoder().encode(JSON.stringify(raw.payload)).length > PAYLOAD_BYTES) throw new ApiError("INVALID_ARGUMENT", "PAYLOAD_TOO_LARGE");
  return { kind: kind as SyncKind, id: raw.id, payload: deleted ? null : raw.payload, updatedAt: Math.min(updatedAt, now + FUTURE_SLACK_MS), deleted };
}

export class LibrarySyncService {
  private readonly now: () => number;
  public constructor(private readonly deps: LibraryDeps) { this.now = deps.now ?? Date.now; }

  private async limit(uid: string): Promise<void> {
    const minute = Math.floor(this.now() / 60_000);
    const [row] = await this.deps.sql.query<{ count: number }>(`insert into library.request_log (uid, minute, count) values ($1, $2, 1)
      on conflict (uid, minute) do update set count = library.request_log.count + 1 returning count`, [uid, minute]);
    if (Number(row?.count ?? 0) > REQUESTS_PER_MINUTE) throw new ApiError("RESOURCE_EXHAUSTED", "TOO_MANY_REQUESTS");
    if (minute % 10 === 0) await this.deps.sql.query("delete from library.request_log where minute < $1", [minute - 60]);
  }

  /** Changes after `since` (the server's own counter), oldest first, at most PULL_LIMIT. */
  public async pull(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.limit(user.uid);
    const since = Number(input.since ?? 0);
    if (!Number.isSafeInteger(since) || since < 0) throw new ApiError("INVALID_ARGUMENT", "SINCE");
    const rows = await this.deps.sql.query<{ kind: SyncKind; item_id: string; payload: unknown; deleted: boolean; updated_at: string | number; seq: string | number }>(
      "select kind, item_id, payload, deleted, updated_at, seq from library.items where uid = $1 and seq > $2 order by seq limit $3", [user.uid, since, PULL_LIMIT + 1]);
    const page = rows.slice(0, PULL_LIMIT);
    return { items: page.map(row => ({ kind: row.kind, id: row.item_id, payload: row.payload, deleted: row.deleted, updatedAt: Number(row.updated_at) })),
      cursor: page.length ? Number(page[page.length - 1]!.seq) : since, more: rows.length > PULL_LIMIT };
  }

  /** Each item is kept only if it is newer than what the server has (a deletion wins a tie). */
  public async push(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.limit(user.uid);
    const list = Array.isArray(input.items) ? input.items : null;
    if (!list || list.length > PUSH_LIMIT) throw new ApiError("INVALID_ARGUMENT", "ITEMS");
    const now = this.now(), items = list.map(value => item(value, now));
    let accepted = 0;
    await this.deps.sql.transaction(async sql => {
      for (const value of items) {
        const rows = await sql.query(`insert into library.items (uid, kind, item_id, payload, deleted, updated_at) values ($1, $2, $3, $4::jsonb, $5, $6)
          on conflict (uid, kind, item_id) do update set payload = excluded.payload, deleted = excluded.deleted, updated_at = excluded.updated_at, seq = nextval('library.change_seq')
          where excluded.updated_at > library.items.updated_at or (excluded.updated_at = library.items.updated_at and excluded.deleted and not library.items.deleted)
          returning seq`, [user.uid, value.kind, value.id, value.payload === null ? null : JSON.stringify(value.payload), value.deleted, value.updatedAt]);
        accepted += rows.length;
      }
    });
    return { accepted, ignored: items.length - accepted };
  }

  /**
   * The old site's library, copied once to this account: the Supabase Auth user with the same
   * verified e-mail (public.user_library_books / user_preferences). Without those tables, or
   * without a verified e-mail, nothing happens. An old user is never claimed twice.
   */
  public async claimLegacy(user: FirebaseUser): Promise<unknown> {
    await this.limit(user.uid);
    if (!user.email || !user.emailVerified) return { claimed: 0, reason: "EMAIL_NOT_VERIFIED" };
    const [tables] = await this.deps.sql.query<{ users: string | null; books: string | null; prefs: string | null }>(
      "select to_regclass('auth.users')::text as users, to_regclass('public.user_library_books')::text as books, to_regclass('public.user_preferences')::text as prefs");
    if (!tables?.users || !tables.books) return { claimed: 0, reason: "NO_LEGACY_LIBRARY" };
    const emailHash = hashEmail(user.email);
    return this.deps.sql.transaction(async sql => {
      const [old] = await sql.query<{ id: string }>(`select id from auth.users where email_confirmed_at is not null
        and encode(sha256(convert_to(lower(btrim(email::text)), 'UTF8')), 'hex') = $1 limit 1`, [emailHash]);
      if (!old) return { claimed: 0, reason: "NO_LEGACY_USER" };
      const claimed = await sql.query("insert into library.legacy_claims (supabase_user_id, uid) values ($1, $2) on conflict do nothing returning uid", [old.id, user.uid]);
      if (!claimed.length) return { claimed: 0, reason: "ALREADY_CLAIMED" };
      // Newer devices win: the old copy enters as a change from the moment it was last updated.
      const books = await sql.query(`insert into library.items (uid, kind, item_id, payload, deleted, updated_at)
        select $1, 'book', book_id, metadata, false, greatest(1, (extract(epoch from updated_at) * 1000)::bigint) from public.user_library_books where user_id = $2
        on conflict (uid, kind, item_id) do nothing returning item_id`, [user.uid, old.id]);
      let prefs: unknown[] = [];
      if (tables.prefs) prefs = await sql.query(`insert into library.items (uid, kind, item_id, payload, deleted, updated_at)
        select $1, 'preference', 'legacy-web', to_jsonb(p) - 'user_id', false, greatest(1, (extract(epoch from p.updated_at) * 1000)::bigint) from public.user_preferences p where p.user_id = $2
        on conflict (uid, kind, item_id) do nothing returning item_id`, [user.uid, old.id]);
      await sql.query("update library.legacy_claims set items = $2 where supabase_user_id = $1", [old.id, books.length + prefs.length]);
      return { claimed: books.length + prefs.length };
    });
  }
}

/** Account deletion (accountService): everything this account synced. Fixed statements, no transaction of its own. */
export async function eraseLibrary(sql: Query, uid: string): Promise<void> {
  await sql.query("delete from library.items where uid = $1", [uid]);
  await sql.query("delete from library.request_log where uid = $1", [uid]);
  // The claim record keeps the old user id from being claimed again by someone else; the uid is not kept.
  await sql.query("update library.legacy_claims set uid = 'deleted' where uid = $1", [uid]);
}

export function libraryHandler(deps: LibraryDeps): (request: Request) => Promise<Response> {
  const service = new LibrarySyncService(deps), log = deps.log ?? consoleLog;
  return async request => {
    try {
      if (request.method !== "POST") return json({ error: { status: "INVALID_ARGUMENT", message: "POST_ONLY" } }, 405);
      const user = await deps.auth.verify(bearer(request)), input = await body(request, 2_000_000);
      switch (route(request, "library")) {
        case "/pull": return json(await service.pull(user, input));
        case "/push": return json(await service.push(user, input));
        case "/claim-legacy": return json(await service.claimLegacy(user));
        default: throw new ApiError("NOT_FOUND", "UNKNOWN_ROUTE");
      }
    } catch (error) { return failure(error, log); }
  };
}
