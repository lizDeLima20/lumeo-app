import type { CommunityApi } from "./CommunityApi";
import {
  CommunityError, type AuthorPage, type AuthorProfile, type CommunityComment, type CommunityWork, type Feed, type FeedQuery,
  type ModerationQueue, type ModerationReport, type ReportReason, type WorkDraft,
} from "./CommunityTypes";

/**
 * The Community in memory, with the server's main rules (review before publishing, blocks,
 * counters): for `npm run dev` in a browser and the layout checks. Never used by the Android app,
 * nothing is sent anywhere, everything is gone when the page closes. The person is a moderator
 * here, so the whole flow can be tried.
 */
export class PreviewCommunityApi implements CommunityApi {
  private readonly authors = new Map<string, AuthorProfile>();
  private readonly works = new Map<string, CommunityWork>();
  private readonly commentList: CommunityComment[] = [];
  private readonly likes = new Set<string>();
  private readonly follows = new Set<string>();
  private readonly blocked = new Set<string>();
  private readonly reports: ModerationReport[] = [];
  private sequence = 0;
  /** A demonstration, not Lumeo's server: the screens say so. */
  public readonly demo = true;

  public constructor(private readonly uid = "preview-user", seed: { authors?: AuthorProfile[]; works?: Partial<CommunityWork>[] } = {}) {
    seed.authors?.forEach(author => this.authors.set(author.uid, author));
    seed.works?.forEach(work => { const full = this.complete(work); this.works.set(full.id, full); });
  }

  /** Everything it holds, to be kept between visits (a Vercel test preview keeps it in the browser). */
  public snapshot(): string {
    return JSON.stringify({ v: 1, authors: [...this.authors], works: [...this.works], comments: this.commentList, likes: [...this.likes], follows: [...this.follows],
      blocked: [...this.blocked], reports: this.reports, sequence: this.sequence });
  }

  /** What `snapshot` kept, back in place; anything unreadable is ignored (the preview starts empty). */
  public restore(raw: string): void {
    try {
      const value = JSON.parse(raw) as { v?: number; authors?: [string, AuthorProfile][]; works?: [string, CommunityWork][]; comments?: CommunityComment[]; likes?: string[];
        follows?: string[]; blocked?: string[]; reports?: ModerationReport[]; sequence?: number };
      if (value?.v !== 1) return;
      value.authors?.forEach(([key, author]) => this.authors.set(key, author));
      value.works?.forEach(([key, work]) => this.works.set(key, work));
      this.commentList.push(...(value.comments ?? []));
      value.likes?.forEach(item => this.likes.add(item)); value.follows?.forEach(item => this.follows.add(item)); value.blocked?.forEach(item => this.blocked.add(item));
      this.reports.push(...(value.reports ?? []));
      this.sequence = Math.max(this.sequence, Number(value.sequence) || 0);
    } catch { /* a broken copy: start empty */ }
  }

  private id(): string { this.sequence++; return `00000000-0000-4000-8000-${String(this.sequence).padStart(12, "0")}`; }

  private complete(work: Partial<CommunityWork>): CommunityWork {
    const author = this.authors.get(work.authorUid ?? this.uid);
    return { id: this.id(), authorUid: this.uid, authorName: author?.penName ?? "", authorPhoto: author?.photoUrl ?? null, kind: "book", title: "", synopsis: "", genre: "",
      language: "pt-BR", coverUrl: null, driveUrl: null, format: null, aiUsage: "none", aiNotes: "", status: "draft", likes: 0, comments: 0, liked: false, reviewNote: null,
      submittedAt: null, publishedAt: null, updatedAt: new Date().toISOString(), mine: (work.authorUid ?? this.uid) === this.uid, ...work };
  }

  private view(work: CommunityWork): CommunityWork {
    return { ...work, liked: this.likes.has(`${work.id}:${this.uid}`), mine: work.authorUid === this.uid, reviewNote: work.authorUid === this.uid ? work.reviewNote : null };
  }

  private visible(work: CommunityWork): boolean {
    return work.status === "published" && this.authors.get(work.authorUid)?.status !== "suspended" && !this.blocked.has(work.authorUid);
  }

  public async me() { return { author: this.authors.get(this.uid) ?? null, moderator: true }; }

  public async saveProfile(input: Parameters<CommunityApi["saveProfile"]>[0]) {
    if (input.penName.trim().length < 2) throw new CommunityError("INVALID_ARGUMENT", "PEN_NAME");
    const author: AuthorProfile = { uid: this.uid, penName: input.penName.trim(), bio: input.bio.trim(), photoUrl: input.photoUrl, photoSource: input.photoSource, status: "active" };
    this.authors.set(this.uid, author);
    this.works.forEach((work, id) => { if (work.authorUid === this.uid) this.works.set(id, { ...work, authorName: author.penName, authorPhoto: author.photoUrl }); });
    return author;
  }

  public async author(uid: string): Promise<AuthorPage> {
    const author = this.authors.get(uid);
    if (!author) throw new CommunityError("NOT_FOUND", "AUTHOR");
    return { author, works: [...this.works.values()].filter(work => work.authorUid === uid && work.status === "published").map(work => this.view(work)),
      followers: [...this.follows].filter(key => key.endsWith(`>${uid}`)).length, following: this.follows.has(`${this.uid}>${uid}`), blocked: this.blocked.has(uid), self: uid === this.uid };
  }

  public async feed(query: FeedQuery): Promise<Feed> {
    const all = [...this.works.values()].filter(work => this.visible(work));
    const works = all.filter(work => (!query.kind || work.kind === query.kind) && (!query.genre || work.genre === query.genre)
      && (query.scope !== "following" || this.follows.has(`${this.uid}>${work.authorUid}`)))
      .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt))).map(work => this.view(work));
    const counts = new Map<string, number>();
    all.forEach(work => { if (work.genre) counts.set(work.genre, (counts.get(work.genre) ?? 0) + 1); });
    return { works, genres: [...counts].map(([genre, count]) => ({ genre, works: count })), next: null };
  }

  public async work(id: string) {
    const work = this.works.get(id);
    if (!work || (work.authorUid !== this.uid && !this.visible(work))) throw new CommunityError("NOT_FOUND", "WORK");
    return this.view(work);
  }

  public async open(id: string) { const work = await this.work(id); if (work.status !== "published" || !work.driveUrl) throw new CommunityError("FAILED_PRECONDITION", "NOT_READABLE"); return work.driveUrl; }

  public async mine() { return [...this.works.values()].filter(work => work.authorUid === this.uid).map(work => this.view(work)); }

  public async saveWork(draft: WorkDraft) {
    const author = this.authors.get(this.uid);
    if (!author) throw new CommunityError("FAILED_PRECONDITION", "PROFILE_REQUIRED");
    const current = draft.id ? this.works.get(draft.id) : undefined;
    if (draft.id && (!current || current.authorUid !== this.uid)) throw new CommunityError("NOT_FOUND", "WORK");
    const base = current ?? this.complete({ authorUid: this.uid });
    const status = current?.status === "published" ? "pending" : base.status;
    const work: CommunityWork = { ...base, ...draft, id: base.id, authorName: author.penName, authorPhoto: author.photoUrl, status, updatedAt: new Date().toISOString() };
    this.works.set(work.id, work); return this.view(work);
  }

  public async submit(id: string) {
    const work = this.works.get(id);
    if (!work || work.authorUid !== this.uid) throw new CommunityError("NOT_FOUND", "WORK");
    const missing = [!work.title.trim() && "TITLE", work.synopsis.trim().length < 20 && "SYNOPSIS", !work.genre && "GENRE", !work.coverUrl && "COVER", !work.driveUrl && "DRIVE_URL"].filter(Boolean);
    if (missing.length) throw new CommunityError("FAILED_PRECONDITION", `INCOMPLETE:${missing.join(",")}`);
    const next = { ...work, status: "pending" as const, submittedAt: new Date().toISOString(), reviewNote: null };
    this.works.set(id, next); return this.view(next);
  }

  public async withdraw(id: string) {
    const work = this.works.get(id);
    if (!work || work.authorUid !== this.uid) throw new CommunityError("NOT_FOUND", "WORK");
    const next = { ...work, status: "draft" as const }; this.works.set(id, next); return this.view(next);
  }

  public async deleteWork(id: string) { const work = this.works.get(id); if (work?.authorUid === this.uid) this.works.delete(id); }

  public async like(workId: string, liked: boolean) {
    const work = await this.work(workId), key = `${workId}:${this.uid}`, had = this.likes.has(key);
    if (liked) this.likes.add(key); else this.likes.delete(key);
    const likes = Math.max(0, work.likes + (liked && !had ? 1 : !liked && had ? -1 : 0));
    this.works.set(workId, { ...(this.works.get(workId) as CommunityWork), likes });
    return { liked, likes };
  }

  public async comments(workId: string) { return this.commentList.filter(comment => comment.workId === workId && !this.blocked.has(comment.authorUid)); }

  public async comment(workId: string, body: string, kind: "comment" | "suggestion", parentId?: string) {
    const work = await this.work(workId), author = this.authors.get(this.uid);
    if (!body.trim()) throw new CommunityError("INVALID_ARGUMENT", "BODY");
    this.commentList.push({ id: this.id(), workId, authorUid: this.uid, authorName: author?.penName ?? null, authorPhoto: author?.photoUrl ?? null, parentId: parentId ?? null, kind, body: body.trim(), createdAt: new Date().toISOString(), mine: true });
    this.works.set(workId, { ...(this.works.get(workId) as CommunityWork), comments: work.comments + 1 });
  }

  public async deleteComment(id: string) {
    const index = this.commentList.findIndex(comment => comment.id === id);
    if (index < 0) return;
    const [removed] = this.commentList.splice(index, 1), work = removed && this.works.get(removed.workId);
    if (work) this.works.set(work.id, { ...work, comments: Math.max(0, work.comments - 1) });
  }

  public async follow(authorUid: string, following: boolean) { if (following) this.follows.add(`${this.uid}>${authorUid}`); else this.follows.delete(`${this.uid}>${authorUid}`); }
  public async block(uid: string, blocked: boolean) { if (blocked) { this.blocked.add(uid); this.follows.delete(`${this.uid}>${uid}`); } else this.blocked.delete(uid); }
  public async blocks() { return [...this.blocked].map(uid => ({ uid, penName: this.authors.get(uid)?.penName ?? null })); }

  public async report(targetType: "work" | "comment" | "author", targetId: string, reason: ReportReason, details: string) {
    const summary = targetType === "work" ? this.works.get(targetId)?.title : targetType === "comment" ? this.commentList.find(item => item.id === targetId)?.body : this.authors.get(targetId)?.penName;
    this.reports.push({ id: this.id(), targetType, targetId, targetAuthor: null, reason, details, summary: summary ?? null, total: 1, createdAt: new Date().toISOString() });
  }

  public async queue(): Promise<ModerationQueue> { return { works: [...this.works.values()].filter(work => work.status === "pending").map(work => this.view(work)), reports: [...this.reports] }; }

  public async review(workId: string, decision: "approve" | "reject", note: string) {
    const work = this.works.get(workId);
    if (!work || work.status !== "pending") throw new CommunityError("FAILED_PRECONDITION", "NOT_PENDING");
    if (decision === "reject" && note.trim().length < 3) throw new CommunityError("INVALID_ARGUMENT", "NOTE");
    this.works.set(workId, { ...work, status: decision === "approve" ? "published" : "rejected", publishedAt: decision === "approve" ? work.publishedAt ?? new Date().toISOString() : work.publishedAt, reviewNote: note.trim() || null });
  }

  public async resolve(reportId: string, action: "dismiss" | "remove" | "suspend") {
    const report = this.reports.find(item => item.id === reportId);
    if (!report) throw new CommunityError("NOT_FOUND", "REPORT");
    if (action === "remove" && report.targetType === "work") { const work = this.works.get(report.targetId); if (work) this.works.set(work.id, { ...work, status: "removed" }); }
    if (action === "remove" && report.targetType === "comment") await this.deleteComment(report.targetId);
    this.reports.splice(0, this.reports.length, ...this.reports.filter(item => !(item.targetType === report.targetType && item.targetId === report.targetId)));
  }

  public async suspend(uid: string, suspended: boolean) { const author = this.authors.get(uid); if (author) this.authors.set(uid, { ...author, status: suspended ? "suspended" : "active" }); }
}
