// Comunidade Lumeo (supabase/functions/community): profiles, work links, likes, comments, follows,
// blocks, reports and moderation. Files never pass through here: works stay in the authors' Drives.
// See docs/COMMUNITY.md. Every route needs a Firebase sign-in (the app is signed in).
import type { FirebaseUser, TokenVerifier } from "./firebaseToken.ts";
import { bearer } from "./firebaseToken.ts";
import { ApiError, body, consoleLog, failure, json, route, type Log } from "./http.ts";
import type { Sql } from "./sql.ts";

/** Compares a published work's Drive file with what was approved: "changed"/"gone" take it off the feed. */
export type FileCheck = (fileId: string, approved: { md5: string | null; version: string | null }) => Promise<"same" | "changed" | "gone" | "unknown">;
export interface CommunityDeps { sql: Sql; auth: TokenVerifier; now?: () => number; log?: Log; checkFile?: FileCheck }

export type WorkStatus = "draft" | "pending" | "published" | "rejected" | "removed";
const KINDS = ["book", "comic"] as const, AI = ["none", "assisted", "generated"] as const, LANGUAGES = ["pt-BR", "pt-PT", "en-US", "es"] as const;
const REASONS = ["spam", "offensive", "sexual", "violence", "copyright", "minors", "other"] as const;
export const COMMENTS_PER_HOUR = 30, REPORTS_PER_DAY = 20, SUBMISSIONS_PER_DAY = 10, FEED_LIMIT = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_HOSTS = ["drive.google.com", "lh3.googleusercontent.com", "lh4.googleusercontent.com", "lh5.googleusercontent.com", "lh6.googleusercontent.com", "drive.usercontent.google.com"];

// ---- Input checks: everything the app sends is read as untrusted. -----------------------------

function str(value: unknown, name: string, max: number, min = 0): string {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw new ApiError("INVALID_ARGUMENT", name);
  // Control characters out (line breaks kept), spaces trimmed.
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (clean.length < min || clean.length > max) throw new ApiError("INVALID_ARGUMENT", name);
  return clean;
}
function oneOf<T extends string>(value: unknown, options: readonly T[], name: string): T {
  if (typeof value === "string" && (options as readonly string[]).includes(value)) return value as T;
  throw new ApiError("INVALID_ARGUMENT", name);
}
function uuid(value: unknown, name = "ID"): string {
  if (typeof value === "string" && UUID.test(value)) return value.toLowerCase();
  throw new ApiError("INVALID_ARGUMENT", name);
}
function uidOf(value: unknown): string {
  if (typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value)) return value;
  throw new ApiError("INVALID_ARGUMENT", "UID");
}

/** A Google Drive link to a file or a folder, normalized; anything else is refused. */
export function driveLink(value: unknown): { url: string; id: string; folder: boolean } | null {
  const text = str(value, "DRIVE_URL", 500);
  if (!text) return null;
  let url: URL;
  try { url = new URL(text); } catch { throw new ApiError("INVALID_ARGUMENT", "DRIVE_URL"); }
  if (url.protocol !== "https:" || !["drive.google.com", "docs.google.com"].includes(url.hostname)) throw new ApiError("INVALID_ARGUMENT", "DRIVE_URL");
  const parts = url.pathname.split("/").filter(Boolean), folder = parts.indexOf("folders"), file = parts.indexOf("d");
  const id = folder >= 0 ? parts[folder + 1] : file >= 0 ? parts[file + 1] : url.searchParams.get("id") ?? undefined;
  if (!id || !/^[A-Za-z0-9_-]{10,200}$/.test(id)) throw new ApiError("INVALID_ARGUMENT", "DRIVE_URL");
  return folder >= 0 ? { url: `https://drive.google.com/drive/folders/${id}`, id, folder: true } : { url: `https://drive.google.com/file/d/${id}/view`, id, folder: false };
}

/** An image link (cover, photo): https on Google's image hosts only (Drive previews, Google photos). */
export function imageLink(value: unknown, name: string): string | null {
  const text = str(value, name, 500);
  if (!text) return null;
  let url: URL;
  try { url = new URL(text); } catch { throw new ApiError("INVALID_ARGUMENT", name); }
  if (url.protocol !== "https:" || !IMAGE_HOSTS.includes(url.hostname)) throw new ApiError("INVALID_ARGUMENT", name);
  return url.toString();
}

// ---- Rows to answers. ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
const at = (value: unknown): string | null => value instanceof Date ? value.toISOString() : typeof value === "string" ? new Date(value).toISOString() : null;
const num = (value: unknown): number => Number(value ?? 0) || 0;

// The columns of a work card, written out in every query: SQL is never assembled from pieces.

function work(row: Row, viewer: string, moderator: boolean, liked = false): Record<string, unknown> {
  const own = row.author_uid === viewer;
  return {
    id: row.id, authorUid: row.author_uid, authorName: row.pen_name, authorPhoto: row.photo_url ?? null, kind: row.kind, title: row.title,
    synopsis: row.synopsis, genre: row.genre, language: row.language, coverUrl: row.cover_url ?? null, driveUrl: row.drive_url ?? null, format: row.format ?? null,
    aiUsage: row.ai_usage, aiNotes: row.ai_notes, status: row.status, likes: num(row.likes_count), comments: num(row.comments_count), liked,
    // The reviewer's note is for the author and the moderators only.
    reviewNote: own || moderator ? row.review_note ?? null : null,
    submittedAt: at(row.submitted_at), publishedAt: at(row.published_at), updatedAt: at(row.updated_at), mine: own,
  };
}

function author(row: Row): Record<string, unknown> {
  return { uid: row.uid, penName: row.pen_name, bio: row.bio, photoUrl: row.photo_url ?? null, photoSource: row.photo_source, status: row.status };
}

// ---- The service. -------------------------------------------------------------------------------

export class CommunityService {
  private readonly sql: Sql;
  private readonly now: () => number;
  private readonly checkFile: FileCheck | null;

  public constructor(deps: CommunityDeps) { this.sql = deps.sql; this.now = deps.now ?? Date.now; this.checkFile = deps.checkFile ?? null; }

  /** The automatic moderation's tables (202612020001), when that migration was applied. */
  private async moderationReady(): Promise<boolean> {
    const [row] = await this.sql.query<{ found: string | null }>("select to_regclass('community.moderation_jobs')::text as found");
    return Boolean(row?.found);
  }

  private async moderator(uid: string): Promise<boolean> {
    return (await this.sql.query("select 1 from community.moderators where uid = $1", [uid])).length > 0;
  }

  /** The author who writes must exist and not be suspended. */
  private async activeAuthor(uid: string): Promise<Row> {
    const [row] = await this.sql.query<Row>("select * from community.authors where uid = $1", [uid]);
    if (!row) throw new ApiError("FAILED_PRECONDITION", "PROFILE_REQUIRED");
    if (row.status !== "active") throw new ApiError("PERMISSION_DENIED", "SUSPENDED");
    return row;
  }

  /** Anyone signed in who is not suspended may react (like, comment, follow, report). */
  private async notSuspended(uid: string): Promise<void> {
    const [row] = await this.sql.query<Row>("select status from community.authors where uid = $1", [uid]);
    if (row && row.status !== "active") throw new ApiError("PERMISSION_DENIED", "SUSPENDED");
  }

  public async me(user: FirebaseUser): Promise<unknown> {
    const [row] = await this.sql.query<Row>("select * from community.authors where uid = $1", [user.uid]);
    return { author: row ? author(row) : null, moderator: await this.moderator(user.uid) };
  }

  public async saveProfile(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const penName = str(input.penName, "PEN_NAME", 60, 2), bio = str(input.bio, "BIO", 600);
    const photoSource = oneOf(input.photoSource ?? "none", ["none", "google", "drive"] as const, "PHOTO_SOURCE");
    const photoUrl = photoSource === "none" ? null : imageLink(input.photoUrl, "PHOTO_URL");
    if (photoSource !== "none" && !photoUrl) throw new ApiError("INVALID_ARGUMENT", "PHOTO_URL");
    const [existing] = await this.sql.query<Row>("select status from community.authors where uid = $1", [user.uid]);
    if (existing && existing.status !== "active") throw new ApiError("PERMISSION_DENIED", "SUSPENDED");
    const taken = await this.sql.query("select 1 from community.authors where lower(btrim(pen_name)) = lower($1) and uid <> $2", [penName, user.uid]);
    if (taken.length) throw new ApiError("FAILED_PRECONDITION", "PEN_NAME_TAKEN");
    const [row] = await this.sql.query<Row>(`insert into community.authors (uid, pen_name, bio, photo_url, photo_source) values ($1, $2, $3, $4, $5)
      on conflict (uid) do update set pen_name = excluded.pen_name, bio = excluded.bio, photo_url = excluded.photo_url, photo_source = excluded.photo_source, updated_at = now()
      returning *`, [user.uid, penName, bio, photoUrl, photoSource]);
    return { author: author(row as Row) };
  }

  /** An author's public page: the profile, the published works, followers, and the viewer's relation. */
  public async authorPage(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const uid = uidOf(input.uid), moderator = await this.moderator(user.uid);
    const [row] = await this.sql.query<Row>("select * from community.authors where uid = $1", [uid]);
    if (!row || (row.status !== "active" && uid !== user.uid && !moderator)) throw new ApiError("NOT_FOUND", "AUTHOR");
    const works = await this.sql.query<Row>(`select w.id, w.author_uid, a.pen_name, a.photo_url, w.kind, w.title, w.synopsis, w.genre, w.language, w.cover_url, w.drive_url, w.format, w.ai_usage, w.ai_notes, w.status, w.review_note, w.likes_count, w.comments_count, w.submitted_at, w.published_at, w.updated_at from community.works w join community.authors a on a.uid = w.author_uid
      where w.author_uid = $1 and w.status = 'published' order by w.published_at desc limit 100`, [uid]);
    const [counts] = await this.sql.query<Row>(`select (select count(*) from community.follows where author_uid = $1) as followers,
      exists (select 1 from community.follows where author_uid = $1 and follower_uid = $2) as following,
      exists (select 1 from community.blocks where blocker_uid = $2 and blocked_uid = $1) as blocked`, [uid, user.uid]);
    return { author: author(row), works: works.map(item => work(item, user.uid, moderator)), followers: num(counts?.followers),
      following: Boolean(counts?.following), blocked: Boolean(counts?.blocked), self: uid === user.uid };
  }

  /** Published works, newest first: everyone's, or only the followed authors'. Blocked and suspended authors never appear. */
  public async feed(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const kind = input.kind ? oneOf(input.kind, KINDS, "KIND") : null, genre = input.genre ? str(input.genre, "GENRE", 40) : null;
    const following = input.scope === "following";
    // Keyset cursor "<published_at>|<id>": no page ever skips or repeats works published in the same instant.
    const cursor = input.before ? str(input.before, "BEFORE", 80).split("|") : null;
    const before = cursor ? new Date(cursor[0] ?? "") : null, beforeId = cursor?.[1] ? uuid(cursor[1], "BEFORE") : "ffffffff-ffff-ffff-ffff-ffffffffffff";
    if (before && Number.isNaN(before.getTime())) throw new ApiError("INVALID_ARGUMENT", "BEFORE");
    const limit = Math.min(FEED_LIMIT, Math.max(1, num(input.limit) || 20));
    const rows = await this.sql.query<Row>(`select w.id, w.author_uid, a.pen_name, a.photo_url, w.kind, w.title, w.synopsis, w.genre, w.language, w.cover_url, w.drive_url, w.format, w.ai_usage, w.ai_notes, w.status, w.review_note, w.likes_count, w.comments_count, w.submitted_at, w.published_at, w.updated_at, exists (select 1 from community.likes l where l.work_id = w.id and l.uid = $1) as liked
      from community.works w join community.authors a on a.uid = w.author_uid
      where w.status = 'published' and a.status = 'active'
        and not exists (select 1 from community.blocks b where (b.blocker_uid = $1 and b.blocked_uid = w.author_uid) or (b.blocker_uid = w.author_uid and b.blocked_uid = $1))
        and ($2::text is null or w.kind = $2) and ($3::text is null or w.genre = $3) and ($4::timestamptz is null or (w.published_at, w.id) < ($4::timestamptz, $7::uuid))
        and (not $5::boolean or exists (select 1 from community.follows f where f.follower_uid = $1 and f.author_uid = w.author_uid))
      order by w.published_at desc, w.id desc limit $6`, [user.uid, kind, genre, before ? before.toISOString() : null, following, limit, beforeId]);
    const genres = await this.sql.query<Row>(`select genre, count(*) as works from community.works w join community.authors a on a.uid = w.author_uid
      where w.status = 'published' and a.status = 'active' and w.genre <> '' group by genre order by count(*) desc, genre limit 40`);
    return { works: rows.map(row => work(row, user.uid, false, Boolean(row.liked))), genres: genres.map(row => ({ genre: row.genre, works: num(row.works) })),
      next: rows.length === limit ? `${at(rows[rows.length - 1]?.published_at)}|${rows[rows.length - 1]?.id}` : null };
  }

  /** A work's page: published ones for everyone; drafts, pending and rejected ones for their author and moderators. */
  public async workPage(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const id = uuid(input.id), moderator = await this.moderator(user.uid);
    const [row] = await this.sql.query<Row>(`select w.id, w.author_uid, a.pen_name, a.photo_url, w.kind, w.title, w.synopsis, w.genre, w.language, w.cover_url, w.drive_url, w.format, w.ai_usage, w.ai_notes, w.status, w.review_note, w.likes_count, w.comments_count, w.submitted_at, w.published_at, w.updated_at, a.status as author_status, exists (select 1 from community.likes l where l.work_id = w.id and l.uid = $2) as liked
      from community.works w join community.authors a on a.uid = w.author_uid where w.id = $1`, [id, user.uid]);
    if (!row) throw new ApiError("NOT_FOUND", "WORK");
    const visible = row.author_uid === user.uid || moderator || (row.status === "published" && row.author_status === "active");
    if (!visible || (!moderator && row.author_uid !== user.uid && await this.blockedBetween(user.uid, String(row.author_uid)))) throw new ApiError("NOT_FOUND", "WORK");
    return { work: work(row, user.uid, moderator, Boolean(row.liked)) };
  }

  private async blockedBetween(a: string, b: string): Promise<boolean> {
    return (await this.sql.query("select 1 from community.blocks where (blocker_uid = $1 and blocked_uid = $2) or (blocker_uid = $2 and blocked_uid = $1)", [a, b])).length > 0;
  }

  /** "Ler": the file's link, for a published work whose Drive file is still the one approved. */
  public async open(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const id = uuid(input.id);
    const page = await this.workPage(user, { id }) as { work: { status: string; driveUrl: string | null; authorUid: string } };
    if (page.work.status !== "published" || !page.work.driveUrl) throw new ApiError("FAILED_PRECONDITION", "NOT_READABLE");
    const fileId = /\/file\/d\/([A-Za-z0-9_-]{10,200})/.exec(page.work.driveUrl)?.[1];
    if (this.checkFile && fileId && await this.moderationReady()) {
      const [row] = await this.sql.query<Row>("select approved_md5, approved_version from community.works where id = $1", [id]);
      if (row && (row.approved_md5 || row.approved_version)) {
        const state = await this.checkFile(fileId, { md5: (row.approved_md5 as string | null) ?? null, version: (row.approved_version as string | null) ?? null }).catch(() => "unknown" as const);
        if (state === "changed") {
          await this.sql.query("update community.works set status = 'pending', submitted_at = now(), review_note = 'AUTO:file.changed_after_approval', approved_md5 = null, approved_version = null, approved_size = null where id = $1 and status = 'published'", [id]);
          await this.sql.query("insert into community.moderation_jobs (work_id, kind) values ($1, 'submit') on conflict do nothing", [id]);
          throw new ApiError("FAILED_PRECONDITION", "CHANGED_SINCE_APPROVAL");
        }
        if (state === "gone") { await this.sql.query("update community.works set status = 'unavailable' where id = $1 and status = 'published'", [id]); throw new ApiError("FAILED_PRECONDITION", "FILE_UNAVAILABLE"); }
      }
    }
    return { driveUrl: page.work.driveUrl };
  }

  public async mine(user: FirebaseUser): Promise<unknown> {
    const rows = await this.sql.query<Row>(`select w.id, w.author_uid, a.pen_name, a.photo_url, w.kind, w.title, w.synopsis, w.genre, w.language, w.cover_url, w.drive_url, w.format, w.ai_usage, w.ai_notes, w.status, w.review_note, w.likes_count, w.comments_count, w.submitted_at, w.published_at, w.updated_at from community.works w join community.authors a on a.uid = w.author_uid
      where w.author_uid = $1 order by w.updated_at desc limit 200`, [user.uid]);
    return { works: rows.map(row => work(row, user.uid, false)) };
  }

  /**
   * Creates or edits the author's own work. Never public by this: a new work is a draft; a
   * published one that changes goes back to review (pending) until a moderator approves again.
   */
  public async saveWork(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.activeAuthor(user.uid);
    const fields = {
      kind: oneOf(input.kind, KINDS, "KIND"), title: str(input.title, "TITLE", 120, 1), synopsis: str(input.synopsis, "SYNOPSIS", 2000),
      genre: str(input.genre, "GENRE", 40), language: oneOf(input.language ?? "pt-BR", LANGUAGES, "LANGUAGE"),
      cover: imageLink(input.coverUrl, "COVER_URL"), drive: driveLink(input.driveUrl),
      format: input.format ? oneOf(input.format, ["pdf", "epub", "cbz", "folder"] as const, "FORMAT") : null,
      ai: oneOf(input.aiUsage ?? "none", AI, "AI_USAGE"), aiNotes: str(input.aiNotes, "AI_NOTES", 500),
    };
    const format = fields.drive?.folder ? "folder" : fields.format;
    const values = [fields.kind, fields.title, fields.synopsis, fields.genre, fields.language, fields.cover, fields.drive?.url ?? null, fields.drive?.id ?? null, format, fields.ai, fields.aiNotes];
    if (!input.id) {
      const [row] = await this.sql.query<Row>(`insert into community.works (author_uid, kind, title, synopsis, genre, language, cover_url, drive_url, drive_file_id, format, ai_usage, ai_notes)
        values ($12, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`, [...values, user.uid]);
      return this.workPage(user, { id: row?.id });
    }
    const id = uuid(input.id);
    const [current] = await this.sql.query<Row>("select author_uid, status from community.works where id = $1", [id]);
    if (!current || current.author_uid !== user.uid) throw new ApiError("NOT_FOUND", "WORK");
    if (current.status === "removed") throw new ApiError("FAILED_PRECONDITION", "REMOVED");
    await this.sql.query(`update community.works set kind = $1, title = $2, synopsis = $3, genre = $4, language = $5, cover_url = $6, drive_url = $7, drive_file_id = $8,
      format = $9, ai_usage = $10, ai_notes = $11, updated_at = now(),
      status = case when status = 'published' then 'pending' else status end,
      submitted_at = case when status = 'published' then now() else submitted_at end,
      approved_fingerprint = case when status = 'published' then null else approved_fingerprint end
      where id = $12`, [...values, id]);
    return this.workPage(user, { id });
  }

  /** "Solicitar publicação": a complete draft (or a rejected work, corrected) goes to the review queue. */
  public async submit(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.activeAuthor(user.uid);
    const id = uuid(input.id);
    const [row] = await this.sql.query<Row>("select * from community.works where id = $1 and author_uid = $2", [id, user.uid]);
    if (!row) throw new ApiError("NOT_FOUND", "WORK");
    if (row.status !== "draft" && row.status !== "rejected") throw new ApiError("FAILED_PRECONDITION", "NOT_SUBMITTABLE");
    const missing = [!String(row.title ?? "").trim() && "TITLE", String(row.synopsis ?? "").trim().length < 20 && "SYNOPSIS", !String(row.genre ?? "").trim() && "GENRE",
      !row.cover_url && "COVER", !row.drive_url && "DRIVE_URL"].filter(Boolean);
    if (missing.length) throw new ApiError("FAILED_PRECONDITION", `INCOMPLETE:${missing.join(",")}`);
    const [recent] = await this.sql.query<Row>("select count(*) as n from community.works where author_uid = $1 and submitted_at > $2", [user.uid, new Date(this.now() - 86_400_000).toISOString()]);
    if (num(recent?.n) >= SUBMISSIONS_PER_DAY) throw new ApiError("RESOURCE_EXHAUSTED", "SUBMISSIONS");
    await this.sql.query("update community.works set status = 'pending', submitted_at = now(), review_note = null, updated_at = now() where id = $1", [id]);
    // The automatic analysis (if applied) runs before the human review; it never publishes.
    if (await this.moderationReady()) await this.sql.query("insert into community.moderation_jobs (work_id, kind) values ($1, 'submit') on conflict do nothing", [id]);
    return this.workPage(user, { id });
  }

  /** Back to draft: a pending work the author wants to change, or a published one taken down by its author. */
  public async withdraw(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const id = uuid(input.id);
    const rows = await this.sql.query("update community.works set status = 'draft', updated_at = now() where id = $1 and author_uid = $2 and status in ('pending', 'published', 'rejected') returning id", [id, user.uid]);
    if (!rows.length) throw new ApiError("FAILED_PRECONDITION", "NOT_WITHDRAWABLE");
    return this.workPage(user, { id });
  }

  public async deleteWork(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const id = uuid(input.id);
    const rows = await this.sql.query("delete from community.works where id = $1 and author_uid = $2 returning id", [id, user.uid]);
    if (!rows.length) throw new ApiError("NOT_FOUND", "WORK");
    return { deleted: true };
  }

  private async publishedWork(user: FirebaseUser, id: string): Promise<Row> {
    const [row] = await this.sql.query<Row>(`select w.id, w.author_uid from community.works w join community.authors a on a.uid = w.author_uid
      where w.id = $1 and w.status = 'published' and a.status = 'active'`, [id]);
    if (!row || await this.blockedBetween(user.uid, String(row.author_uid))) throw new ApiError("NOT_FOUND", "WORK");
    return row;
  }

  public async like(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.notSuspended(user.uid);
    const id = uuid(input.workId), liked = input.liked !== false;
    await this.publishedWork(user, id);
    return this.sql.transaction(async sql => {
      const changed = liked
        ? await sql.query("insert into community.likes (work_id, uid) values ($1, $2) on conflict do nothing returning work_id", [id, user.uid])
        : await sql.query("delete from community.likes where work_id = $1 and uid = $2 returning work_id", [id, user.uid]);
      if (changed.length) await sql.query(`update community.works set likes_count = greatest(0, likes_count + $2) where id = $1`, [id, liked ? 1 : -1]);
      const [row] = await sql.query<Row>("select likes_count from community.works where id = $1", [id]);
      return { liked, likes: num(row?.likes_count) };
    });
  }

  /** Visible comments of a published work, oldest first, with replies under their parent (the app nests them). */
  public async comments(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const id = uuid(input.workId), moderator = await this.moderator(user.uid);
    const [owner] = await this.sql.query<Row>("select author_uid, status from community.works where id = $1", [id]);
    if (!owner || (owner.status !== "published" && owner.author_uid !== user.uid && !moderator)) throw new ApiError("NOT_FOUND", "WORK");
    const rows = await this.sql.query<Row>(`select c.*, a.pen_name, a.photo_url from community.comments c left join community.authors a on a.uid = c.author_uid
      where c.work_id = $1 and c.status = 'visible' and (a.status is null or a.status = 'active')
        and not exists (select 1 from community.blocks b where b.blocker_uid = $2 and b.blocked_uid = c.author_uid)
      order by c.created_at limit 500`, [id, user.uid]);
    return { comments: rows.map(row => ({ id: row.id, workId: row.work_id, authorUid: row.author_uid, authorName: row.pen_name ?? null, authorPhoto: row.photo_url ?? null,
      parentId: row.parent_id ?? null, kind: row.kind, body: row.body, createdAt: at(row.created_at), mine: row.author_uid === user.uid })) };
  }

  public async comment(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.notSuspended(user.uid);
    const id = uuid(input.workId), kind = oneOf(input.kind ?? "comment", ["comment", "suggestion"] as const, "KIND"), text = str(input.body, "BODY", 1000, 1);
    const parent = input.parentId ? uuid(input.parentId, "PARENT") : null;
    await this.publishedWork(user, id);
    if (parent && !(await this.sql.query("select 1 from community.comments where id = $1 and work_id = $2 and status = 'visible'", [parent, id])).length) throw new ApiError("NOT_FOUND", "PARENT");
    const [recent] = await this.sql.query<Row>("select count(*) as n from community.comments where author_uid = $1 and created_at > $2", [user.uid, new Date(this.now() - 3_600_000).toISOString()]);
    if (num(recent?.n) >= COMMENTS_PER_HOUR) throw new ApiError("RESOURCE_EXHAUSTED", "COMMENTS");
    return this.sql.transaction(async sql => {
      const [row] = await sql.query<Row>("insert into community.comments (work_id, author_uid, parent_id, kind, body) values ($1, $2, $3, $4, $5) returning id", [id, user.uid, parent, kind, text]);
      await sql.query("update community.works set comments_count = comments_count + 1 where id = $1", [id]);
      return { id: row?.id };
    });
  }

  /** The comment's writer, the work's author or a moderator may remove a comment. */
  public async deleteComment(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const id = uuid(input.id), moderator = await this.moderator(user.uid);
    const [row] = await this.sql.query<Row>("select c.author_uid, c.work_id, c.status, w.author_uid as work_author from community.comments c join community.works w on w.id = c.work_id where c.id = $1", [id]);
    if (!row || row.status !== "visible") throw new ApiError("NOT_FOUND", "COMMENT");
    if (row.author_uid !== user.uid && row.work_author !== user.uid && !moderator) throw new ApiError("PERMISSION_DENIED", "NOT_YOURS");
    await this.sql.transaction(async sql => {
      await sql.query("update community.comments set status = 'removed' where id = $1", [id]);
      await sql.query("update community.works set comments_count = greatest(0, comments_count - 1) where id = $1", [row.work_id]);
      if (moderator && row.author_uid !== user.uid) await sql.query("insert into community.moderation_log (moderator_uid, action, target_type, target_id) values ($1, 'remove_comment', 'comment', $2)", [user.uid, id]);
    });
    return { deleted: true };
  }

  public async follow(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.notSuspended(user.uid);
    const uid = uidOf(input.authorUid), following = input.following !== false;
    if (uid === user.uid) throw new ApiError("INVALID_ARGUMENT", "SELF");
    if (following) {
      const [target] = await this.sql.query<Row>("select status from community.authors where uid = $1", [uid]);
      if (!target || target.status !== "active" || await this.blockedBetween(user.uid, uid)) throw new ApiError("NOT_FOUND", "AUTHOR");
      await this.sql.query("insert into community.follows (follower_uid, author_uid) values ($1, $2) on conflict do nothing", [user.uid, uid]);
    } else await this.sql.query("delete from community.follows where follower_uid = $1 and author_uid = $2", [user.uid, uid]);
    return { following };
  }

  /** Blocking also ends any follow between the two, both ways. */
  public async block(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const uid = uidOf(input.uid), blocked = input.blocked !== false;
    if (uid === user.uid) throw new ApiError("INVALID_ARGUMENT", "SELF");
    if (blocked) {
      await this.sql.query("insert into community.blocks (blocker_uid, blocked_uid) values ($1, $2) on conflict do nothing", [user.uid, uid]);
      await this.sql.query("delete from community.follows where (follower_uid = $1 and author_uid = $2) or (follower_uid = $2 and author_uid = $1)", [user.uid, uid]);
    } else await this.sql.query("delete from community.blocks where blocker_uid = $1 and blocked_uid = $2", [user.uid, uid]);
    return { blocked };
  }

  public async blocks(user: FirebaseUser): Promise<unknown> {
    const rows = await this.sql.query<Row>("select b.blocked_uid, a.pen_name from community.blocks b left join community.authors a on a.uid = b.blocked_uid where b.blocker_uid = $1 order by b.created_at desc", [user.uid]);
    return { blocked: rows.map(row => ({ uid: row.blocked_uid, penName: row.pen_name ?? null })) };
  }

  public async report(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    const type = oneOf(input.targetType, ["work", "comment", "author"] as const, "TARGET_TYPE");
    const target = type === "author" ? uidOf(input.targetId) : uuid(input.targetId, "TARGET");
    const reason = oneOf(input.reason, REASONS, "REASON"), details = str(input.details, "DETAILS", 1000);
    const found = type === "work" ? await this.sql.query("select 1 from community.works where id = $1::uuid", [target])
      : type === "comment" ? await this.sql.query("select 1 from community.comments where id = $1::uuid", [target])
      : await this.sql.query("select 1 from community.authors where uid = $1", [target]);
    if (!found.length) throw new ApiError("NOT_FOUND", "TARGET");
    const [recent] = await this.sql.query<Row>("select count(*) as n from community.reports where reporter_uid = $1 and created_at > $2", [user.uid, new Date(this.now() - 86_400_000).toISOString()]);
    if (num(recent?.n) >= REPORTS_PER_DAY) throw new ApiError("RESOURCE_EXHAUSTED", "REPORTS");
    // A second report of the same thing by the same person updates the first.
    await this.sql.query(`insert into community.reports (reporter_uid, target_type, target_id, reason, details) values ($1, $2, $3, $4, $5)
      on conflict (reporter_uid, target_type, target_id) do update set reason = excluded.reason, details = excluded.details, status = 'open', created_at = now()`,
      [user.uid, type, target, reason, details]);
    return { reported: true };
  }

  // ---- Moderation (moderators only). --------------------------------------------------------------

  private async requireModerator(user: FirebaseUser): Promise<void> {
    if (!(await this.moderator(user.uid))) throw new ApiError("PERMISSION_DENIED", "MODERATORS_ONLY");
  }

  public async queue(user: FirebaseUser): Promise<unknown> {
    await this.requireModerator(user);
    const works = await this.sql.query<Row>(`select w.id, w.author_uid, a.pen_name, a.photo_url, w.kind, w.title, w.synopsis, w.genre, w.language, w.cover_url, w.drive_url, w.format, w.ai_usage, w.ai_notes, w.status, w.review_note, w.likes_count, w.comments_count, w.submitted_at, w.published_at, w.updated_at from community.works w join community.authors a on a.uid = w.author_uid
      where w.status = 'pending' order by w.submitted_at limit 100`);
    const reports = await this.sql.query<Row>(`select r.*, (select count(*) from community.reports o where o.target_type = r.target_type and o.target_id = r.target_id and o.status = 'open') as total,
      case r.target_type when 'work' then (select title from community.works where id::text = r.target_id)
        when 'comment' then (select body from community.comments where id::text = r.target_id)
        else (select pen_name from community.authors where uid = r.target_id) end as summary,
      case r.target_type when 'work' then (select author_uid from community.works where id::text = r.target_id)
        when 'comment' then (select author_uid from community.comments where id::text = r.target_id) else r.target_id end as target_author
      from community.reports r where r.status = 'open' order by r.created_at limit 200`);
    const auto = new Map<string, Row>();
    if (works.length && await this.moderationReady()) {
      for (const row of await this.sql.query<Row>(`select distinct on (work_id) work_id, verdict, risk, reasons from community.moderation_results
        where work_id = any($1::uuid[]) order by work_id, created_at desc`, [works.map(row => String(row.id))])) auto.set(String(row.work_id), row);
    }
    const ranked = works.map(row => ({ ...work(row, user.uid, true), auto: auto.has(String(row.id)) ? { verdict: auto.get(String(row.id))!.verdict, risk: num(auto.get(String(row.id))!.risk), reasons: auto.get(String(row.id))!.reasons } : null }))
      .sort((a, b) => (b.auto?.risk ?? 50) - (a.auto?.risk ?? 50));
    return { works: ranked, reports: reports.map(row => ({ id: row.id, targetType: row.target_type, targetId: row.target_id,
      targetAuthor: row.target_author ?? null, reason: row.reason, details: row.details, summary: row.summary ?? null, total: num(row.total), createdAt: at(row.created_at) })) };
  }

  public async review(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.requireModerator(user);
    const id = uuid(input.workId), decision = oneOf(input.decision, ["approve", "reject"] as const, "DECISION");
    const note = str(input.note, "NOTE", 1000, decision === "reject" ? 3 : 0) || null;
    const rows = await this.sql.query(decision === "approve"
      ? "update community.works set status = 'published', published_at = coalesce(published_at, now()), review_note = $2, updated_at = now() where id = $1 and status = 'pending' returning id"
      : "update community.works set status = 'rejected', review_note = $2, updated_at = now() where id = $1 and status = 'pending' returning id", [id, note]);
    if (!rows.length) throw new ApiError("FAILED_PRECONDITION", "NOT_PENDING");
    // What the file was when it was analyzed: a later change takes the work off the feed (recheck, /work/open).
    if (decision === "approve" && await this.moderationReady()) await this.sql.query(`update community.works w set approved_md5 = r.fingerprint->>'md5', approved_version = r.fingerprint->>'version',
      approved_size = nullif(r.fingerprint->>'size', '')::bigint from (select fingerprint from community.moderation_results where work_id = $1 and fingerprint is not null order by created_at desc limit 1) r where w.id = $1`, [id]);
    await this.sql.query("insert into community.moderation_log (moderator_uid, action, target_type, target_id, note) values ($1, $2, 'work', $3, $4)", [user.uid, decision, id, note]);
    return { status: decision === "approve" ? "published" : "rejected" };
  }

  /** A report closed: dismissed, or acted on (the target removed, or its author suspended). */
  public async resolve(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.requireModerator(user);
    const id = uuid(input.reportId), action = oneOf(input.action, ["dismiss", "remove", "suspend"] as const, "ACTION"), note = str(input.note, "NOTE", 1000) || null;
    const [report] = await this.sql.query<Row>("select * from community.reports where id = $1", [id]);
    if (!report) throw new ApiError("NOT_FOUND", "REPORT");
    const type = String(report.target_type), target = String(report.target_id);
    await this.sql.transaction(async sql => {
      if (action === "remove") {
        if (type === "work") await sql.query("update community.works set status = 'removed', review_note = $2, updated_at = now() where id::text = $1", [target, note]);
        else if (type === "comment") {
          const [comment] = await sql.query<Row>("update community.comments set status = 'removed' where id::text = $1 and status = 'visible' returning work_id", [target]);
          if (comment) await sql.query("update community.works set comments_count = greatest(0, comments_count - 1) where id = $1", [comment.work_id]);
        } else throw new ApiError("INVALID_ARGUMENT", "USE_SUSPEND");
        await sql.query("insert into community.moderation_log (moderator_uid, action, target_type, target_id, note) values ($1, $2, $3, $4, $5)", [user.uid, type === "work" ? "remove_work" : "remove_comment", type, target, note]);
      }
      if (action === "suspend") {
        const owner = type === "author" ? [{ author_uid: target }]
          : type === "work" ? await sql.query<Row>("select author_uid from community.works where id::text = $1", [target])
          : await sql.query<Row>("select author_uid from community.comments where id::text = $1", [target]);
        const uid = String(owner[0]?.author_uid ?? "");
        if (!uid) throw new ApiError("NOT_FOUND", "TARGET");
        await sql.query("update community.authors set status = 'suspended', suspended_reason = $2, updated_at = now() where uid = $1", [uid, note]);
        await sql.query("insert into community.moderation_log (moderator_uid, action, target_type, target_id, note) values ($1, 'suspend', 'author', $2, $3)", [user.uid, uid, note]);
      }
      // Every open report of the same target closes with it.
      await sql.query("update community.reports set status = $3, resolved_by = $4, resolved_at = now() where target_type = $1 and target_id = $2 and status = 'open'",
        [type, target, action === "dismiss" ? "dismissed" : "resolved", user.uid]);
      await sql.query("insert into community.moderation_log (moderator_uid, action, target_type, target_id, note) values ($1, $2, 'report', $3, $4)", [user.uid, action === "dismiss" ? "dismiss_report" : "resolve_report", id, note]);
    });
    return { resolved: true };
  }

  public async suspend(user: FirebaseUser, input: Record<string, unknown>): Promise<unknown> {
    await this.requireModerator(user);
    const uid = uidOf(input.uid), suspended = input.suspended !== false, note = str(input.note, "NOTE", 1000) || null;
    if (uid === user.uid) throw new ApiError("INVALID_ARGUMENT", "SELF");
    const rows = await this.sql.query("update community.authors set status = $2, suspended_reason = $3, updated_at = now() where uid = $1 returning uid", [uid, suspended ? "suspended" : "active", suspended ? note : null]);
    if (!rows.length) throw new ApiError("NOT_FOUND", "AUTHOR");
    await this.sql.query("insert into community.moderation_log (moderator_uid, action, target_type, target_id, note) values ($1, $2, 'author', $3, $4)", [user.uid, suspended ? "suspend" : "unsuspend", uid, note]);
    return { suspended };
  }

  /** Account deletion: everything of this person in the Community (the moderation log keeps only ids). */
  public async eraseAccount(uid: string): Promise<void> {
    await this.sql.transaction(sql => eraseCommunity(sql, uid));
  }
}

/** The Community part of an account deletion, inside the caller's transaction (accountService runs it). */
export async function eraseCommunity(sql: Pick<Sql, "query">, uid: string): Promise<void> {
  // Counters of other people's works lose this person's likes and comments.
  await sql.query(`update community.works w set likes_count = greatest(0, likes_count - (select count(*) from community.likes l where l.work_id = w.id and l.uid = $1))
    where exists (select 1 from community.likes l where l.work_id = w.id and l.uid = $1)`, [uid]);
  await sql.query(`update community.works w set comments_count = greatest(0, comments_count - (select count(*) from community.comments c where c.work_id = w.id and c.author_uid = $1 and c.status = 'visible'))
    where exists (select 1 from community.comments c where c.work_id = w.id and c.author_uid = $1)`, [uid]);
  await sql.query("delete from community.likes where uid = $1", [uid]);
  await sql.query("delete from community.comments where author_uid = $1", [uid]);
  await sql.query("delete from community.follows where follower_uid = $1", [uid]);
  await sql.query("delete from community.blocks where blocker_uid = $1 or blocked_uid = $1", [uid]);
  await sql.query("delete from community.reports where reporter_uid = $1", [uid]);
  await sql.query("delete from community.moderators where uid = $1", [uid]);
  // The profile and its works (and their likes, comments and follows) go with it.
  await sql.query("delete from community.authors where uid = $1", [uid]);
}

/** What anyone may see without signing in: published works of active authors, and those authors.
 *  Never a draft, a review note, a report or another reader's data. Cached by the CDN. */
const PUBLIC_CACHE = "public, max-age=60, s-maxage=300, stale-while-revalidate=86400";

function publicWork(row: Row): Record<string, unknown> {
  return { id: row.id, kind: row.kind, title: row.title, synopsis: row.synopsis, genre: row.genre, language: row.language, coverUrl: row.cover_url ?? null,
    authorUid: row.author_uid, authorName: row.pen_name, aiUsage: row.ai_usage, likes: num(row.likes_count), publishedAt: at(row.published_at) };
}

export async function publicPage(sql: Sql, type: string, id: string): Promise<Record<string, unknown> | null> {
  if (type === "work") {
    if (!UUID.test(id)) return null;
    const [row] = await sql.query<Row>(`select w.id, w.kind, w.title, w.synopsis, w.genre, w.language, w.cover_url, w.author_uid, a.pen_name, w.ai_usage, w.likes_count, w.published_at
      from community.works w join community.authors a on a.uid = w.author_uid where w.id = $1 and w.status = 'published' and a.status = 'active'`, [id.toLowerCase()]);
    return row ? { work: publicWork(row) } : null;
  }
  if (type === "author") {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
    const [author] = await sql.query<Row>("select uid, pen_name, bio, photo_url from community.authors where uid = $1 and status = 'active'", [id]);
    if (!author) return null;
    const works = await sql.query<Row>(`select w.id, w.kind, w.title, w.synopsis, w.genre, w.language, w.cover_url, w.author_uid, a.pen_name, w.ai_usage, w.likes_count, w.published_at
      from community.works w join community.authors a on a.uid = w.author_uid where w.author_uid = $1 and w.status = 'published' order by w.published_at desc limit 60`, [id]);
    return { author: { uid: author.uid, penName: author.pen_name, bio: author.bio, photoUrl: author.photo_url ?? null }, works: works.map(publicWork) };
  }
  return null;
}

export function communityHandler(deps: CommunityDeps): (request: Request) => Promise<Response> {
  const service = new CommunityService(deps), log = deps.log ?? consoleLog;
  return async request => {
    try {
      // Public pages (no sign-in): GET /community/public/work/<id> | /community/public/author/<uid>.
      const publicMatch = /^\/public\/(work|author)\/([A-Za-z0-9_-]{1,128})$/.exec(route(request, "community"));
      if (request.method === "GET" && publicMatch) {
        const value = await publicPage(deps.sql, publicMatch[1]!, publicMatch[2]!);
        if (!value) return new Response(JSON.stringify({ error: { status: "NOT_FOUND", message: "NOT_FOUND" } }), { status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=30, s-maxage=60" } });
        return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": PUBLIC_CACHE } });
      }
      if (request.method !== "POST") return json({ error: { status: "INVALID_ARGUMENT", message: "POST_ONLY" } }, 405);
      const user = await deps.auth.verify(bearer(request)), input = await body(request, 8192);
      switch (route(request, "community")) {
        case "/me": return json(await service.me(user));
        case "/profile/save": return json(await service.saveProfile(user, input));
        case "/author": return json(await service.authorPage(user, input));
        case "/feed": return json(await service.feed(user, input));
        case "/work": return json(await service.workPage(user, input));
        case "/mine": return json(await service.mine(user));
        case "/work/open": return json(await service.open(user, input));
        case "/work/save": return json(await service.saveWork(user, input));
        case "/work/submit": return json(await service.submit(user, input));
        case "/work/withdraw": return json(await service.withdraw(user, input));
        case "/work/delete": return json(await service.deleteWork(user, input));
        case "/like": return json(await service.like(user, input));
        case "/comments": return json(await service.comments(user, input));
        case "/comment": return json(await service.comment(user, input));
        case "/comment/delete": return json(await service.deleteComment(user, input));
        case "/follow": return json(await service.follow(user, input));
        case "/block": return json(await service.block(user, input));
        case "/blocks": return json(await service.blocks(user));
        case "/report": return json(await service.report(user, input));
        case "/mod/queue": return json(await service.queue(user));
        case "/mod/review": return json(await service.review(user, input));
        case "/mod/resolve": return json(await service.resolve(user, input));
        case "/mod/suspend": return json(await service.suspend(user, input));
        default: throw new ApiError("NOT_FOUND", "UNKNOWN_ROUTE");
      }
    } catch (error) { return failure(error, log); }
  };
}
