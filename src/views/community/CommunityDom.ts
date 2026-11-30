import type { TranslationKey } from "../../i18n/I18nManager";
import { AuthorDriveFailure } from "../../community/AuthorDrive";
import { CommunityError, COMMUNITY_GENRES, type AiUsage, type CommunityWork, type WorkStatus } from "../../community/CommunityTypes";
import { LumeoCommunity } from "../../community/LumeoCommunity";
import { button, el, tr } from "../studio/StudioDom";

export { button, el, labelled, tr } from "../studio/StudioDom";

/** Where the Community screens go. */
export interface CommunityNavigation {
  feed(): void;
  work(id: string): void;
  author(uid: string): void;
  myWorks(): void;
  moderation(): void;
  studio(projectId?: string): void;
}

const STATUS_KEYS: Readonly<Record<WorkStatus, TranslationKey>> = {
  draft: "community.status.draft", pending: "community.status.pending", published: "community.status.published", rejected: "community.status.rejected", removed: "community.status.removed",
  unavailable: "community.status.unavailable",
};
const AI_KEYS: Readonly<Record<AiUsage, TranslationKey>> = { none: "community.ai.none", assisted: "community.ai.assisted", generated: "community.ai.generated" };

export function statusChip(status: WorkStatus): HTMLElement {
  const chip = el("span", "community-chip", tr(STATUS_KEYS[status])); chip.dataset.status = status; return chip;
}

export function aiLabel(usage: AiUsage): string { return tr(AI_KEYS[usage]); }

/** A genre key as words; a genre the app does not know is shown as it came. */
export function genreLabel(genre: string): string {
  return (COMMUNITY_GENRES as readonly string[]).includes(genre) ? tr(`community.genre.${genre}` as TranslationKey) : genre;
}

export function kindLabel(kind: "book" | "comic"): string { return tr(kind === "comic" ? "community.kind.comic" : "community.kind.book"); }

/** A cover from the author's Drive, or a plain card with the title when there is none (or it fails). */
export function cover(work: Pick<CommunityWork, "coverUrl" | "title">, className = "community-cover"): HTMLElement {
  const box = el("div", className);
  const fallback = (): void => { box.replaceChildren(el("span", "community-cover__title", work.title)); box.classList.add("is-fallback"); };
  if (!work.coverUrl) { fallback(); return box; }
  const image = el("img"); image.src = work.coverUrl; image.alt = tr("community.coverOf", { title: work.title }); image.loading = "lazy"; image.referrerPolicy = "no-referrer";
  image.addEventListener("error", fallback, { once: true });
  box.append(image); return box;
}

export function avatar(name: string | null, photo: string | null, className = "community-avatar"): HTMLElement {
  const box = el("span", className); box.setAttribute("aria-hidden", "true");
  const initial = (): void => { box.replaceChildren(document.createTextNode((name ?? "?").trim().charAt(0).toUpperCase() || "?")); };
  if (photo) {
    const image = el("img"); image.src = photo; image.alt = ""; image.referrerPolicy = "no-referrer"; image.addEventListener("error", initial, { once: true }); box.append(image);
  } else initial();
  return box;
}

/** A work in a grid: cover, title, author, genre and what the reader needs at a glance. */
export function workCard(work: CommunityWork, open: () => void, options: { showStatus?: boolean } = {}): HTMLElement {
  const card = button("community-card", "", open);
  card.setAttribute("aria-label", tr("community.openWork", { title: work.title, author: work.authorName }));
  const info = el("span", "community-card__info");
  info.append(el("strong", "community-card__title", work.title), el("span", "community-card__author", work.authorName),
    el("span", "community-card__meta", [kindLabel(work.kind), work.genre ? genreLabel(work.genre) : ""].filter(Boolean).join(" · ")));
  const foot = el("span", "community-card__foot");
  foot.append(el("span", "community-card__likes", `♥ ${work.likes}`));
  if (work.aiUsage !== "none") foot.append(el("span", "community-chip community-chip--ai", aiLabel(work.aiUsage)));
  if (options.showStatus) foot.append(statusChip(work.status));
  info.append(foot);
  card.append(cover(work, "community-cover community-card__cover"), info);
  return card;
}

/** The message for a failed Community request, in the person's language; never a server detail. */
export function communityErrorText(error: unknown): string {
  if (error instanceof AuthorDriveFailure) {
    const keys: Partial<Record<AuthorDriveFailure["code"], TranslationKey>> = {
      DRIVE_DENIED: "community.drive.denied", INVALID_DRIVE_LINK: "community.error.driveLink", DRIVE_NOT_AVAILABLE: "community.drive.unavailable",
      DRIVE_FULL: "community.drive.full", DRIVE_REAUTHORIZE: "community.drive.reauthorize", DRIVE_RATE_LIMITED: "community.drive.rateLimited",
    };
    return tr(keys[error.code] ?? "community.drive.failed");
  }
  if (LumeoCommunity.closed(error)) return tr("community.error.closed");
  if (!(error instanceof CommunityError)) return tr("community.error.generic");
  const detail = error.detail;
  if (detail.startsWith("INCOMPLETE:")) {
    const names: Record<string, TranslationKey> = { TITLE: "community.field.title", SYNOPSIS: "community.field.synopsis", GENRE: "community.field.genre", COVER: "community.field.cover", DRIVE_URL: "community.field.file" };
    return tr("community.error.incomplete", { fields: detail.slice(11).split(",").map(name => names[name] ? tr(names[name] as TranslationKey) : name).join(", ") });
  }
  const known: Record<string, TranslationKey> = {
    PROFILE_REQUIRED: "community.error.profileRequired", SUSPENDED: "community.error.suspended", PEN_NAME_TAKEN: "community.error.penNameTaken",
    DRIVE_URL: "community.error.driveLink", COVER_URL: "community.error.imageLink", PHOTO_URL: "community.error.imageLink", PEN_NAME: "community.error.penName",
    NOTE: "community.error.noteRequired", SIGN_IN_REQUIRED: "community.error.signIn",
    CHANGED_SINCE_APPROVAL: "community.error.changed", FILE_UNAVAILABLE: "community.error.fileUnavailable", NOT_READABLE: "community.error.notReadable",
  };
  if (known[detail]) return tr(known[detail] as TranslationKey);
  if (error.status === "RESOURCE_EXHAUSTED") return tr("community.error.tooMany");
  if (error.status === "UNAUTHENTICATED") return tr("community.error.signIn");
  if (error.status === "NOT_FOUND") return tr("community.error.notFound");
  if (error.status === "PERMISSION_DENIED") return tr("community.error.denied");
  if (error.status === "INVALID_ARGUMENT") return tr("community.error.invalid");
  return tr("community.error.generic");
}

/** A modal panel in the app's dialog style; `build` fills it and gets `close`. Resolves when closed. */
export function openDialog(titleText: string, build: (panel: HTMLElement, close: () => void) => void, className = ""): Promise<void> {
  return new Promise(resolve => {
    const dialog = el("dialog", `catalog-genre-dialog community-dialog ${className}`.trim());
    const panel = el("section", "catalog-genre-dialog__panel community-dialog__panel");
    const head = el("header", "community-dialog__head"), title = el("h2", "community-dialog__title", titleText);
    title.id = `community-dialog-${Math.random().toString(36).slice(2, 8)}`; panel.setAttribute("aria-labelledby", title.id);
    const close = button("reward-dialog__close", "×", () => dialog.close()); close.setAttribute("aria-label", tr("community.close"));
    head.append(title, close); panel.append(head);
    build(panel, () => dialog.close());
    dialog.append(panel);
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => { dialog.remove(); resolve(); }, { once: true });
    document.body.append(dialog); dialog.showModal();
  });
}

export function relativeDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(document.documentElement.lang || undefined, { day: "numeric", month: "short", year: "numeric" }).format(date);
}

/** A status line for loading and errors at the top of a screen. */
export function statusLine(): HTMLParagraphElement { const line = el("p", "community-status"); line.setAttribute("role", "status"); return line; }

/** A review note as the author reads it: the automatic ones ("AUTO:<code>") in plain words; a moderator's as written. */
export function reviewNoteText(note: string): string {
  if (!note.startsWith("AUTO:")) return note;
  const code = note.slice(5);
  if (code === "file.changed_after_approval") return tr("community.auto.changed");
  if (code.startsWith("link.")) return tr("community.auto.link");
  return tr("community.auto.file", { code });
}
