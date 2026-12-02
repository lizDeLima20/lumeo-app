import { driveImageUrl, parseWorkLink, type DriveUpload, type Placement } from "../../community/AuthorDrive";
import type { AiUsage, CommunityWork, WorkDraft, WorkFormat, WorkKind } from "../../community/CommunityTypes";
import type { StudioExportFormat } from "../export/StudioExportService";

/** What the author tells about the work (the card readers see after moderation). */
export interface PublishDetails {
  readonly title: string;
  readonly synopsis: string;
  readonly genre: string;
  readonly language: string;
  readonly aiUsage: AiUsage;
  readonly aiNotes: string;
  /** The author's pen name, when the account has no author profile yet (the Community requires one). */
  readonly penName?: string;
}

/** Where the work's file comes from: sent now to the author's Drive, or a link the author already has. */
export type PublishFile = { readonly mode: "upload"; readonly format: StudioExportFormat }
  /** `cover`: a Drive link to the cover picture; without it, a file's own first page (Google's preview) is the cover. */
  | { readonly mode: "link"; readonly url: string; readonly cover?: string };

/** A problem the author fixes in the form (nothing was sent). */
export type PublishProblem = "missingPenName" | "missingTitle" | "shortSynopsis" | "missingGenre" | "missingLink" | "invalidLink" | "missingCover" | "invalidCover" | "linkNotPublic" | "uploadUnavailable";

/** The Community sends for review only works with a synopsis this long (and a cover and a file). */
export const SYNOPSIS_MIN = 20;
export class PublishProblemError extends Error {
  public constructor(public readonly problem: PublishProblem) { super(problem); this.name = "PublishProblemError"; }
}

/** The steps shown while it works. */
export type PublishStep = { readonly step: "exporting"; readonly done: number; readonly total: number } | { readonly step: "uploading" | "checking" | "sending" };

/** The Community, as far as publishing needs it (LumeoCommunity has all of it). */
export interface PublishCommunity {
  readonly api: { saveWork(draft: WorkDraft): Promise<CommunityWork>; submit(id: string): Promise<CommunityWork>;
    saveProfile(input: { penName: string; bio: string; photoUrl: string | null; photoSource: "none" | "google" | "drive" }): Promise<unknown> };
  /** The author's Drive (drive.file: only the files the Lumeo creates); null where it is not available. */
  readonly drive: { publish(name: string, mimeType: string, bytes: Uint8Array, placement: Placement): Promise<DriveUpload> } | null;
  workOf(projectId: string): Promise<string | null>;
  link(projectId: string, workId: string | null): Promise<void>;
}

/** The Estúdio's work, as far as publishing needs it: its file in a format, and its cover. */
export interface PublishSource {
  readonly projectId: string;
  export(format: StudioExportFormat, onProgress: (done: number, total: number) => void): Promise<{ name: string; mimeType: string; bytes: Uint8Array }>;
  cover(): Promise<{ bytes: Uint8Array } | null>;
}

/**
 * "Publicar" from the Estúdio, in one call: the file goes to the author's own Google Drive
 * ("Lumeo — Meu Feed", shared as "anyone with the link: reader") with the cover, or a Drive link
 * the author pasted is checked with the public key; then the work's card is saved and sent to
 * moderation. Nothing becomes public before a moderator approves it. A Studio project keeps its
 * link to the work, so publishing again updates the same work (and replaces the same Drive file).
 */
export class StudioPublication {
  public constructor(private readonly community: PublishCommunity, private readonly kind: WorkKind,
    /** The Estúdio's project, or null for a finished work published by its link. */
    private readonly source: PublishSource | null,
    /** Whether a pasted link opens for readers (PublicDriveFiles.check). */
    private readonly checkLink: (url: string) => Promise<"public" | "not-public" | "unknown">) {}

  /** The account has no author profile yet: it is made with the pen name, right before the work is sent. */
  public needsAuthor = false;

  /** Whether the file can be sent to the author's Drive from here. */
  public get canUpload(): boolean { return Boolean(this.source && this.community.drive); }

  /** The first thing to fix before sending, or null. */
  public problem(details: PublishDetails, file: PublishFile): PublishProblem | null {
    if (this.needsAuthor && !details.penName?.trim()) return "missingPenName";
    if (!details.title.trim()) return "missingTitle";
    if (details.synopsis.trim().length < SYNOPSIS_MIN) return "shortSynopsis";
    if (!details.genre) return "missingGenre";
    if (file.mode === "upload") return this.canUpload ? null : "uploadUnavailable";
    if (!file.url.trim()) return "missingLink";
    let link: ReturnType<typeof parseWorkLink>;
    try { link = parseWorkLink(file.url); } catch { return "invalidLink"; }
    if (file.cover?.trim()) { try { if (parseWorkLink(file.cover).kind !== "file") return "invalidCover"; } catch { return "invalidCover"; } }
    // A folder has no first page to show: its cover is a picture the author points to.
    else if (link.kind === "folder") return "missingCover";
    return null;
  }

  /** Sends it: file, cover, card, moderation. Resolves with the work as the Community saved it, and how the link was checked. */
  public async publish(details: PublishDetails, file: PublishFile, onStep: (step: PublishStep) => void = () => undefined): Promise<{ work: CommunityWork; link: "public" | "unknown" }> {
    const problem = this.problem(details, file);
    if (problem) throw new PublishProblemError(problem);
    const folder = this.kind === "comic" ? "publicComics" as const : "publicBooks" as const;
    let driveUrl: string, format: WorkFormat | null, coverUrl: string | null = null, checked: "public" | "unknown" = "public";
    if (file.mode === "upload") {
      const source = this.source!, drive = this.community.drive!;
      const exported = await source.export(file.format, (done, total) => onStep({ step: "exporting", done, total }));
      onStep({ step: "uploading" });
      const upload = await drive.publish(exported.name, exported.mimeType, exported.bytes, { folder, role: "workFile" });
      driveUrl = upload.viewUrl; format = file.format;
      const cover = await source.cover().catch(() => null);
      if (cover) coverUrl = driveImageUrl((await drive.publish("capa-lumeo.jpg", "image/jpeg", cover.bytes, { folder, role: "workCover" })).fileId);
    } else {
      const link = parseWorkLink(file.url);
      onStep({ step: "checking" });
      const state = await this.checkLink(link.url).catch(() => "unknown" as const);
      if (state === "not-public") throw new PublishProblemError("linkNotPublic");
      checked = state;
      driveUrl = link.url; format = link.kind === "folder" ? "folder" : StudioPublication.formatOf(file.url);
      // The cover: the picture the author pointed to, or the file's own first page (Drive's preview of a public file).
      coverUrl = driveImageUrl(file.cover?.trim() ? parseWorkLink(file.cover).id : link.id);
    }
    onStep({ step: "sending" });
    // A first work: the author's profile (pen name only; photo and bio are set later in "Minhas obras").
    if (this.needsAuthor) { await this.community.api.saveProfile({ penName: details.penName!.trim(), bio: "", photoUrl: null, photoSource: "none" }); this.needsAuthor = false; }
    const existing = this.source ? await this.community.workOf(this.source.projectId).catch(() => null) : null;
    let work = await this.community.api.saveWork({ ...(existing ? { id: existing } : {}), kind: this.kind, title: details.title.trim(), synopsis: details.synopsis.trim(),
      genre: details.genre, language: details.language, coverUrl, driveUrl, format, aiUsage: details.aiUsage, aiNotes: details.aiNotes.trim() });
    // Same rule as the Community's own form: a draft or a rejected work is sent for review; a published one goes back to review when saved.
    if (work.status === "draft" || work.status === "rejected") work = await this.community.api.submit(work.id);
    if (this.source) await this.community.link(this.source.projectId, work.id);
    return { work, link: checked };
  }

  /** The format a pasted file link suggests by its name, if it says one. */
  private static formatOf(url: string): WorkFormat | null {
    const name = decodeURIComponent(url).toLowerCase();
    return /\.epub\b/.test(name) ? "epub" : /\.cbz\b/.test(name) ? "cbz" : /\.pdf\b/.test(name) ? "pdf" : null;
  }
}
