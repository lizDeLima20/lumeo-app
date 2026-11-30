/** What the Community server (supabase/functions/_shared/communityService.ts) answers. */
export type WorkKind = "book" | "comic";
export type WorkStatus = "draft" | "pending" | "published" | "rejected" | "removed" | "unavailable";
export type AiUsage = "none" | "assisted" | "generated";
export type WorkFormat = "pdf" | "epub" | "cbz" | "folder";
export type ReportReason = "spam" | "offensive" | "sexual" | "violence" | "copyright" | "minors" | "other";
export const REPORT_REASONS: readonly ReportReason[] = ["spam", "offensive", "sexual", "violence", "copyright", "minors", "other"];
export const AI_USAGES: readonly AiUsage[] = ["none", "assisted", "generated"];

/** The genres an author picks from (keys of community.genre.*); the server stores the key. */
export const COMMUNITY_GENRES = ["fantasy", "adventure", "romance", "drama", "comedy", "horror", "mystery", "scifi", "action", "poetry", "kids", "memoir", "other"] as const;
export type CommunityGenre = typeof COMMUNITY_GENRES[number];

export interface AuthorProfile {
  readonly uid: string;
  readonly penName: string;
  readonly bio: string;
  readonly photoUrl: string | null;
  readonly photoSource: "none" | "google" | "drive";
  readonly status: "active" | "suspended";
}

export interface CommunityWork {
  readonly id: string;
  readonly authorUid: string;
  readonly authorName: string;
  readonly authorPhoto: string | null;
  readonly kind: WorkKind;
  readonly title: string;
  readonly synopsis: string;
  readonly genre: string;
  readonly language: string;
  readonly coverUrl: string | null;
  readonly driveUrl: string | null;
  readonly format: WorkFormat | null;
  readonly aiUsage: AiUsage;
  readonly aiNotes: string;
  readonly status: WorkStatus;
  readonly likes: number;
  readonly comments: number;
  readonly liked: boolean;
  readonly reviewNote: string | null;
  readonly submittedAt: string | null;
  readonly publishedAt: string | null;
  readonly updatedAt: string | null;
  readonly mine: boolean;
}

export interface CommunityComment {
  readonly id: string;
  readonly workId: string;
  readonly authorUid: string;
  readonly authorName: string | null;
  readonly authorPhoto: string | null;
  readonly parentId: string | null;
  readonly kind: "comment" | "suggestion";
  readonly body: string;
  readonly createdAt: string | null;
  readonly mine: boolean;
}

export interface WorkDraft {
  readonly id?: string;
  readonly kind: WorkKind;
  readonly title: string;
  readonly synopsis: string;
  readonly genre: string;
  readonly language: string;
  readonly coverUrl: string | null;
  readonly driveUrl: string | null;
  readonly format: WorkFormat | null;
  readonly aiUsage: AiUsage;
  readonly aiNotes: string;
}

export interface FeedQuery { readonly kind?: WorkKind; readonly genre?: string; readonly scope?: "new" | "following"; readonly before?: string }
export interface Feed { readonly works: CommunityWork[]; readonly genres: { genre: string; works: number }[]; readonly next: string | null }
export interface AuthorPage { readonly author: AuthorProfile; readonly works: CommunityWork[]; readonly followers: number; readonly following: boolean; readonly blocked: boolean; readonly self: boolean }
export interface ModerationReport { readonly id: string; readonly targetType: "work" | "comment" | "author"; readonly targetId: string; readonly targetAuthor: string | null; readonly reason: ReportReason; readonly details: string; readonly summary: string | null; readonly total: number; readonly createdAt: string | null }
/** The automatic analysis shown to moderators (never published by itself). */
export interface AutoReview { readonly verdict: "approved" | "pending" | "rejected"; readonly risk: number; readonly reasons: readonly { code: string; severity: string; where?: string }[] }
export interface ModerationQueue { readonly works: (CommunityWork & { auto?: AutoReview | null })[]; readonly reports: ModerationReport[] }

/** The server's error name ("NOT_FOUND", "UNAVAILABLE"...) and its detail ("PROFILE_REQUIRED", "INCOMPLETE:COVER"...). */
export class CommunityError extends Error {
  public constructor(public readonly status: string, public readonly detail: string = status) { super(detail); this.name = "CommunityError"; }
}
