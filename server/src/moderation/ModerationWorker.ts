import { FileInspector, LIMITS, type Finding, type Inspection } from "./FileInspector.js";
import { decide, RULES_VERSION, textSignals, type TextClassifier, type TextSample } from "./ModerationPolicy.js";

/** The database as the worker uses it (postgres.js in production, PGlite in the tests). */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<T[]>;
  transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
}

/** What Drive says about a public file, without downloading it. */
export interface DriveMetadata { md5: string | null; version: string | null; size: number; mimeType: string }
export type DriveFailure = "NOT_FOUND" | "NOT_SHARED" | "QUOTA" | "UNAVAILABLE";
export interface DriveSource {
  metadata(fileId: string): Promise<DriveMetadata | DriveFailure>;
  /** The bytes, refused past `maxBytes` (never more than that is read). */
  download(fileId: string, maxBytes: number): Promise<Uint8Array | DriveFailure>;
}

/**
 * Public Drive files through the Drive API with the worker's own API key (never in the app):
 * metadata (md5Checksum, version, size) and downloads with a hard size cap, streamed.
 */
export class HttpDriveSource implements DriveSource {
  public constructor(private readonly apiKey: string, private readonly fetcher: typeof fetch = fetch) {}

  private static failure(status: number, reason: string): DriveFailure {
    if (status === 404) return "NOT_FOUND";
    if (reason === "downloadQuotaExceeded" || reason === "rateLimitExceeded" || reason === "userRateLimitExceeded" || status === 429) return "QUOTA";
    if (status === 403 || status === 401) return "NOT_SHARED";
    return "UNAVAILABLE";
  }

  private async fail(response: Response): Promise<DriveFailure> {
    let reason = "";
    try { reason = ((await response.json()) as { error?: { errors?: { reason?: string }[] } }).error?.errors?.[0]?.reason ?? ""; } catch { /* no body */ }
    return HttpDriveSource.failure(response.status, reason);
  }

  public async metadata(fileId: string): Promise<DriveMetadata | DriveFailure> {
    const response = await this.fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=md5Checksum,version,size,mimeType,trashed&supportsAllDrives=true&key=${encodeURIComponent(this.apiKey)}`).catch(() => null);
    if (!response) return "UNAVAILABLE";
    if (!response.ok) return this.fail(response);
    const value = await response.json() as { md5Checksum?: string; version?: string; size?: string; mimeType?: string; trashed?: boolean };
    if (value.trashed) return "NOT_FOUND";
    return { md5: value.md5Checksum ?? null, version: value.version ?? null, size: Number(value.size ?? 0), mimeType: value.mimeType ?? "" };
  }

  public async download(fileId: string, maxBytes: number): Promise<Uint8Array | DriveFailure> {
    const response = await this.fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(this.apiKey)}`).catch(() => null);
    if (!response) return "UNAVAILABLE";
    if (!response.ok || !response.body) return response.ok ? "UNAVAILABLE" : this.fail(response);
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { await reader.cancel().catch(() => undefined); return new Uint8Array(0); }
      chunks.push(value);
    }
    const out = new Uint8Array(total); let at = 0;
    for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
    return out;
  }
}

/** The Drive file id of a stored link (file links only; a folder is inspected file by file later). */
export function fileIdOf(url: string | null): string | null {
  const match = url ? /\/file\/d\/([A-Za-z0-9_-]{10,200})/.exec(url) : null;
  return match ? match[1]! : null;
}

export interface WorkerDeps { sql: Sql; drive: DriveSource; classifier?: TextClassifier | null; now?: () => number; log?: (event: string, data?: Record<string, unknown>) => void }
type Row = Record<string, unknown>;

/**
 * The moderation worker (docs/COMMUNITY_MODERATION.md). It NEVER publishes. Per job:
 * - submit: reads the file's metadata (inaccessible link → pending, asking the author to share it),
 *   downloads it within the size cap, inspects it, reads the card's texts, decides and records the
 *   reasons; only a technically certain problem rejects the work (with a code the author can act on);
 * - recheck (published works, every 6 h): the file changed since approval → off the feed, back to
 *   review; the link stopped working → "unavailable" (hidden); working again and unchanged → back.
 * Several workers may run at once (FOR UPDATE SKIP LOCKED); the file is only held in memory.
 */
export class ModerationWorker {
  public static readonly RECHECK_HOURS = 6;
  public static readonly MAX_ATTEMPTS = 5;
  private readonly inspector = new FileInspector();
  private readonly now: () => number;
  public constructor(private readonly deps: WorkerDeps) { this.now = deps.now ?? Date.now; }

  private log(event: string, data: Record<string, unknown> = {}): void { (this.deps.log ?? ((name, value) => console.log(JSON.stringify({ event: name, ...value }))))(event, data); }

  /** Published works not checked for RECHECK_HOURS get a re-check job (at most `limit` per call). */
  public async scheduleRechecks(limit = 500): Promise<number> {
    const before = new Date(this.now() - ModerationWorker.RECHECK_HOURS * 3_600_000).toISOString();
    const rows = await this.deps.sql.query(`insert into community.moderation_jobs (work_id, kind)
      select id, 'recheck' from community.works where status in ('published', 'unavailable') and (checked_at is null or checked_at < $1)
      order by checked_at nulls first limit $2 on conflict do nothing returning id`, [before, limit]);
    return rows.length;
  }

  /** One job, if there is one: true when a job was processed. */
  public async runOnce(): Promise<boolean> {
    const job = await this.deps.sql.transaction(async sql => {
      const [row] = await sql.query<Row>(`select id, work_id, kind, attempts from community.moderation_jobs where status = 'queued' and not_before <= $1
        order by id limit 1 for update skip locked`, [new Date(this.now()).toISOString()]);
      if (!row) return null;
      await sql.query("update community.moderation_jobs set status = 'running', started_at = $2, attempts = attempts + 1 where id = $1", [row.id, new Date(this.now()).toISOString()]);
      return row;
    });
    if (!job) return false;
    try {
      if (job.kind === "recheck") await this.recheck(String(job.work_id)); else await this.analyze(String(job.work_id));
      await this.deps.sql.query("update community.moderation_jobs set status = 'done', finished_at = $2 where id = $1", [job.id, new Date(this.now()).toISOString()]);
    } catch (error) {
      // Our own failure is never the author's fault: retried later, then left for a human.
      const attempts = Number(job.attempts) + 1, failed = attempts >= ModerationWorker.MAX_ATTEMPTS;
      await this.deps.sql.query("update community.moderation_jobs set status = $2, not_before = $3 where id = $1",
        [job.id, failed ? "failed" : "queued", new Date(this.now() + 2 ** attempts * 60_000).toISOString()]);
      this.log("MODERATION_JOB_FAILED", { kind: job.kind, attempts, reason: error instanceof Error ? error.name : "unknown" });
    }
    return true;
  }

  private async analyze(workId: string): Promise<void> {
    const [work] = await this.deps.sql.query<Row>("select id, status, title, synopsis, ai_notes, drive_url from community.works where id = $1", [workId]);
    if (!work || work.status !== "pending") return;
    const samples: TextSample[] = [{ where: "title", text: String(work.title ?? "") }, { where: "synopsis", text: String(work.synopsis ?? "") }, { where: "ai_notes", text: String(work.ai_notes ?? "") }];
    const fileId = fileIdOf(work.drive_url as string | null);
    let inspection: Inspection | null = null, fingerprint: Record<string, unknown> | null = null;
    const extra: Finding[] = [];
    if (!fileId) extra.push({ code: "link.folder_not_inspected", severity: "attention" });
    else {
      const meta = await this.deps.drive.metadata(fileId);
      if (typeof meta === "string") extra.push({ code: meta === "NOT_FOUND" ? "link.not_found" : meta === "NOT_SHARED" ? "link.not_shared" : "link.unavailable_now", severity: "attention" });
      else if (meta.size > LIMITS.maxBytes) extra.push({ code: "file.too_large", severity: "block" });
      else {
        fingerprint = { md5: meta.md5, version: meta.version, size: meta.size };
        const bytes = await this.deps.drive.download(fileId, LIMITS.maxBytes);
        if (typeof bytes === "string") extra.push({ code: "link.download_failed", severity: "attention" });
        else if (bytes.length === 0 && meta.size > 0) extra.push({ code: "file.too_large", severity: "block" });
        else { inspection = this.inspector.inspect(bytes); samples.push(...inspection.texts.slice(0, 400)); }
      }
    }
    const contextual = this.deps.classifier ? await this.deps.classifier.classify(samples).catch(() => null) : null;
    const verdict = decide(inspection, [...extra, ...textSignals(samples), ...(contextual ?? [])], { contextClassifier: contextual !== null });
    await this.deps.sql.transaction(async sql => {
      await sql.query("insert into community.moderation_results (work_id, verdict, risk, reasons, fingerprint, rules_version) values ($1, $2, $3, $4::jsonb, $5::jsonb, $6)",
        [workId, verdict.verdict, verdict.risk, JSON.stringify(verdict.reasons), fingerprint ? JSON.stringify(fingerprint) : null, RULES_VERSION]);
      await sql.query("update community.works set auto_verdict = $2, auto_risk = $3, checked_at = $4 where id = $1", [workId, verdict.verdict, verdict.risk, new Date(this.now()).toISOString()]);
      // Only a technically certain problem is refused here; the author sees the code and can fix it.
      if (verdict.verdict === "rejected") {
        const code = verdict.reasons.find((reason: Finding) => reason.severity === "block")?.code ?? "file.invalid";
        await sql.query("update community.works set status = 'rejected', review_note = $2, updated_at = now() where id = $1 and status = 'pending'", [workId, `AUTO:${code}`]);
      }
    });
    this.log("MODERATION_ANALYZED", { verdict: verdict.verdict, risk: verdict.risk, reasons: verdict.reasons.length });
  }

  private async recheck(workId: string): Promise<void> {
    const [work] = await this.deps.sql.query<Row>("select id, status, drive_url, approved_md5, approved_version, approved_size from community.works where id = $1", [workId]);
    if (!work || (work.status !== "published" && work.status !== "unavailable")) return;
    const stamp = new Date(this.now()).toISOString(), fileId = fileIdOf(work.drive_url as string | null);
    if (!fileId) { await this.deps.sql.query("update community.works set checked_at = $2 where id = $1", [workId, stamp]); return; }
    const meta = await this.deps.drive.metadata(fileId);
    if (meta === "QUOTA" || meta === "UNAVAILABLE") { await this.deps.sql.query("update community.works set checked_at = $2 where id = $1", [workId, stamp]); return; }
    if (meta === "NOT_FOUND" || meta === "NOT_SHARED") {
      await this.deps.sql.query("update community.works set status = 'unavailable', checked_at = $2 where id = $1 and status = 'published'", [workId, stamp]);
      return;
    }
    // No fingerprint yet (approved before the worker ran): this first look is the reference.
    if (!work.approved_md5 && !work.approved_version) {
      await this.deps.sql.query("update community.works set approved_md5 = $2, approved_version = $3, approved_size = $4, checked_at = $5, status = 'published' where id = $1",
        [workId, meta.md5, meta.version, meta.size, stamp]);
      return;
    }
    const same = meta.md5 === work.approved_md5 && meta.version === work.approved_version;
    if (same) { await this.deps.sql.query("update community.works set status = 'published', checked_at = $2 where id = $1", [workId, stamp]); return; }
    // Changed after approval: off the feed and back to review, with a new analysis.
    await this.deps.sql.transaction(async sql => {
      await sql.query("update community.works set status = 'pending', submitted_at = $2, checked_at = $2, review_note = 'AUTO:file.changed_after_approval', approved_md5 = null, approved_version = null, approved_size = null where id = $1", [workId, stamp]);
      await sql.query("insert into community.moderation_jobs (work_id, kind) values ($1, 'submit') on conflict do nothing", [workId]);
    });
    this.log("MODERATION_FILE_CHANGED", {});
  }
}
