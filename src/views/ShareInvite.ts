import { I18nManager } from "../i18n/I18nManager";
import { READING_FINISHED_EVENT, SHARE_WORK_EVENT, type ReadingFinishedDetail } from "../reader/ReadingProgressService";
import { AUDIOBOOK_FINISHED_EVENT, type AudiobookFinishedDetail } from "../audiobooks/AudiobookPlayer";
import { ShareLumeo, type ShareOutcome } from "../services/ShareLumeo";
import { ShareInvitePolicy } from "../services/ShareInvitePolicy";
import { shareLog, type ShareableContent } from "../services/ContentShare";
import { ShareSheet, type ShareSheetOutcome } from "./ShareSheet";
import { PlayInAppReview } from "../services/PlayInAppReview";

/** What was just finished, until the invitation has been offered. Local data only. */
export type ShareInviteDue = ({ kind: "reading"; bookId?: string } | { kind: "audiobook"; audiobook: AudiobookFinishedDetail }) & {
  /** Already shared from the "Leitura concluída" page: after the reader closes, only Google Play's review is asked. */
  sharedNow?: boolean };

/**
 * "Congratulations on finishing your reading! Why not recommend Lumeo to your friends?"
 *
 * A finished book, comic or audiobook only marks the invitation as due; it appears after the reader is
 * closed, never over a page, and ShareInvitePolicy keeps it rare. It is a small card at the bottom, with
 * no backdrop, that "Not now" (or Esc, or opening another book) puts away. Same for free and Premium.
 *
 * "Share" opens ShareSheet when the work itself can be shared (its own file, or the Drive folder the
 * person added it from); otherwise it recommends Lumeo, as the menu does. Nothing is sent by itself.
 */
export class ShareInvite {
  /** Leaves time for the library to appear and for the closing-book animation of the reader. */
  public static readonly delayMs = 900;
  private due: ShareInviteDue | null = null;
  private card: HTMLElement | null = null;
  private timer = 0;
  private route: string | null = null;

  public constructor(private readonly policy = new ShareInvitePolicy(), private readonly share: () => Promise<ShareOutcome> = () => ShareLumeo.share(),
    private readonly resolve: (due: ShareInviteDue) => Promise<ShareableContent | null> = async () => null,
    private readonly openSheet: (content: ShareableContent) => Promise<ShareSheetOutcome> = content => new ShareSheet(content).open(),
    /** Google Play's own review sheet, asked first; Google decides whether it shows. Never awaited for longer than its own limit. */
    private readonly review: () => Promise<unknown> = () => PlayInAppReview.request()) {}

  public start(): void {
    globalThis.addEventListener?.(READING_FINISHED_EVENT, this.finished);
    globalThis.addEventListener?.(SHARE_WORK_EVENT, this.shareFromCompletion);
    globalThis.addEventListener?.(AUDIOBOOK_FINISHED_EVENT, this.audiobookFinished);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.visibility);
  }

  /** Router.onChange: shown on the first screen after the reader, gone as soon as a reader opens. */
  public routeChanged(route: string | null): void {
    this.route = route;
    window.clearTimeout(this.timer);
    // Moving on is an answer too: the card never follows the reader to another screen.
    this.remove();
    if (route === "reader") return;
    if (!this.due || !route) return;
    this.schedule();
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.present(), ShareInvite.delayMs);
  }

  private readonly finished = (event?: Event): void => {
    const detail = (event as CustomEvent<ReadingFinishedDetail | undefined> | undefined)?.detail;
    // The same work completed twice in a row (the event of the first finish and of the closing page) stays one due.
    if (this.due?.kind === "reading" && this.due.bookId && this.due.bookId === detail?.bookId) return;
    this.due = { kind: "reading", ...(detail?.bookId ? { bookId: detail.bookId } : {}) };
  };

  /** "Compartilhar esta leitura" on the "Leitura concluída" page: the sheet at once, whatever the
   *  invitation's rules say (the person asked). Closing the reader then only asks Google Play's review. */
  private readonly shareFromCompletion = (event?: Event): void => {
    const bookId = (event as CustomEvent<{ bookId?: string } | undefined> | undefined)?.detail?.bookId; if (!bookId) return;
    const due: ShareInviteDue = { kind: "reading", bookId, sharedNow: true };
    this.due = due;
    shareLog("COMPLETION_TAP", { kind: "reading" });
    void this.resolve(due).catch(() => null).then(content => {
      if (!content) { void this.share().then(outcome => { if (outcome === "opened" || outcome === "copied") this.policy.shared(); }); return; }
      void this.openSheet(content).then(outcome => { if (outcome === "opened") this.policy.shared(); });
    });
  };

  /** An audiobook ends wherever the person is (it plays in the background): offered on the next visible, non-reader screen. */
  private readonly audiobookFinished = (event?: Event): void => {
    const detail = (event as CustomEvent<AudiobookFinishedDetail | undefined> | undefined)?.detail; if (!detail) return;
    this.due = { kind: "audiobook", audiobook: detail };
    if (this.route && this.route !== "reader" && !(typeof document !== "undefined" && document.hidden)) this.schedule();
  };

  private readonly visibility = (): void => {
    if (this.due && !document.hidden && this.route && this.route !== "reader" && !this.card) this.schedule();
  };

  /**
   * Finished: Google Play's review sheet first (Google decides), then sharing - which never depends on
   * the review. The full invitation when its rules allow it; otherwise, because sharing a finished work
   * must always be at hand, a discreet bar with "Share" that leaves on its own and changes no counter.
   */
  private async present(): Promise<void> {
    const due = this.due; if (!due) return;
    this.due = null;
    const review = await Promise.resolve(this.review()).catch(() => "error");
    if (due.sharedNow) { shareLog("INVITE", { kind: "reading", shown: "none", reason: "shared-from-completion", review: typeof review === "string" ? review : "done" }); return; }
    const content = await this.resolve(due).catch(() => null);
    const kind = content?.kind ?? (due.kind === "audiobook" ? "audiobook" : "reading");
    shareLog("INVITE_REVIEW", { kind, review: typeof review === "string" ? review : "done" });
    // The person moved on into a reader while this happened: nothing over the page.
    if (this.route === "reader" || this.card) { shareLog("INVITE", { kind, shown: "none", reason: this.card ? "busy" : "reader" }); return; }
    const full = this.policy.canShow();
    shareLog("INVITE", { kind, shown: full ? "full" : content ? "manual" : "none", content: Boolean(content), origin: content?.origin ?? null, folder: Boolean(content?.folder) });
    if (full) this.show(content, due.kind === "audiobook");
    else if (content) this.showManual(content);
  }

  /** "Concluído: «Título»  [Compartilhar]  ×" - small, at the bottom, until answered. */
  public showManual(content: ShareableContent): void {
    if (this.card || typeof document === "undefined") return;
    const i18n = I18nManager.shared;
    const bar = document.createElement("section"); bar.className = "share-invite share-invite--manual";
    bar.setAttribute("role", "status"); bar.setAttribute("aria-label", i18n.t("share.manual.text", { title: content.title }));
    const text = document.createElement("p"); text.className = "share-invite__text"; text.textContent = i18n.t("share.manual.text", { title: content.title });
    const share = document.createElement("button"); share.type = "button"; share.className = "button button--primary share-invite__share";
    share.append(shareIcon(), document.createTextNode(i18n.t("share.invite.share")));
    const close = document.createElement("button"); close.type = "button"; close.className = "share-invite__close"; close.textContent = "×";
    close.setAttribute("aria-label", i18n.t("share.sheet.close"));
    close.addEventListener("click", () => this.remove());
    share.addEventListener("click", () => {
      this.remove();
      shareLog("INVITE_TAP", { mode: "manual", sheet: true });
      const shared = this.openSheet(content).then(outcome => outcome === "opened");;
      void shared.then(done => { if (done) this.policy.shared(); });
    });
    const actions = document.createElement("div"); actions.className = "share-invite__manual-actions";
    actions.append(share, close); bar.append(text, actions);
    // It stays until the person answers (Share or ×) or opens a reader: a bar that left on its own after a few
    // seconds could vanish under the very tap meant for it, and the finished work could no longer be shared.
    document.body.append(bar); this.card = bar;
  }

  public show(content: ShareableContent | null = null, audiobook = false): void {
    this.due = null;
    if (this.card || !this.policy.canShow() || typeof document === "undefined") return;
    const i18n = I18nManager.shared;
    // The work's own sheet whenever there is a work (its folder, or why its file cannot go, and Lumeo); Lumeo alone otherwise.
    const sheet = content;
    const card = document.createElement("section"); card.className = "share-invite";
    card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "false"); card.setAttribute("aria-labelledby", "share-invite-title");
    const title = document.createElement("h2"); title.id = "share-invite-title"; title.className = "share-invite__title"; title.textContent = i18n.t(audiobook ? "share.invite.titleAudio" : "share.invite.title");
    const text = document.createElement("p"); text.className = "share-invite__text"; text.textContent = sheet ? i18n.t("share.invite.textContent", { title: sheet.title }) : i18n.t("share.invite.text");
    const actions = document.createElement("div"); actions.className = "share-invite__actions";
    const later = document.createElement("button"); later.type = "button"; later.className = "button button--secondary"; later.textContent = i18n.t("share.invite.notNow");
    const share = document.createElement("button"); share.type = "button"; share.className = "button button--primary share-invite__share";
    share.append(shareIcon(), document.createTextNode(i18n.t("share.invite.share")));
    later.addEventListener("click", () => { this.policy.dismissed(); this.remove(); });
    share.addEventListener("click", () => {
      this.remove();
      shareLog("INVITE_TAP", { mode: "full", sheet: Boolean(sheet) });
      const shared = sheet ? this.openSheet(sheet).then(outcome => outcome === "opened") : this.share().then(outcome => outcome === "opened" || outcome === "copied");
      void shared.then(done => { if (done) this.policy.shared(); });
    });
    card.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); this.policy.dismissed(); this.remove(); } });
    actions.append(later, share); card.append(title, text, actions);
    document.body.append(card); this.card = card; this.policy.shown();
    // The calm choice gets the focus: Enter or a stray tap never shares by accident.
    later.focus({ preventScroll: true });
  }

  public remove(): void { this.card?.remove(); this.card = null; }
}

/** The usual "share" mark (three linked dots), drawn in the text colour. */
export function shareIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false"); svg.classList.add("share-icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", "M18 16.1c-.8 0-1.5.3-2 .8l-7.1-4.2c.1-.2.1-.5.1-.7s0-.5-.1-.7L16 7.2c.5.5 1.2.8 2 .8 1.7 0 3-1.3 3-3s-1.3-3-3-3-3 1.3-3 3c0 .2 0 .5.1.7L8 9.8C7.5 9.3 6.8 9 6 9c-1.7 0-3 1.3-3 3s1.3 3 3 3c.8 0 1.5-.3 2-.8l7.1 4.2c-.1.2-.1.4-.1.6 0 1.6 1.3 2.9 2.9 2.9s2.9-1.3 2.9-2.9-1.2-2.9-2.8-2.9Z");
  svg.append(path); return svg;
}
