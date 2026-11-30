import { I18nManager } from "../i18n/I18nManager";
import { MONETIZATION } from "../monetization/MonetizationConfig";
import type { AdCreditStatus, RewardKind, RewardNotice, RewardPromptChoice, RewardPrompts } from "../monetization/RewardGate";

/** One compact message: a title with a discreet X, a short text, its buttons and, small, a balance. */
interface Panel<T> {
  title: string; body: string;
  /** The purple "Continuar": watching the rewarded ad, which the text above has just said in so many words. */
  primary?: { label: string; value: T };
  /** The gold "Seja Premium", with what it changes underneath. */
  premium?: T;
  /** A plain secondary choice (e.g. sending a file from the device instead). */
  secondary?: { label: string; value: T };
  detail?: string;
  /** What the X, Esc or a tap outside answer: never the video. */
  dismissed: T;
}

/** The free plan's messages: a video is always the person's choice, and every refusal says why.
 *
 *  Every offer has the same shape - "Adicionar link", "Baixar livro"...: one sentence saying that
 *  continuing means watching a rewarded ad, a purple "Continuar", the gold "Seja Premium" (no required
 *  videos) and an X to close. The answers are the same three as always (watch, premium, later): the
 *  rules, the counters and the rewards stay in RewardGate, untouched. */
export class DialogRewardPrompts implements RewardPrompts {
  public constructor(private readonly openPremiumScreen: () => void, private readonly openLocalImport: () => void) {}

  public offerVideo(kind: RewardKind, status: AdCreditStatus): Promise<RewardPromptChoice> {
    const i18n = I18nManager.shared;
    const left = status.linksLeft ?? 0, limit = status.linkLimit ?? 0;
    const go = { label: i18n.t("ads.offer.continue"), value: "watch" as const };
    // A file from the device: watch or close, nothing else to choose (as before).
    if (kind === "local") return this.panel<RewardPromptChoice>({ title: i18n.t("ads.offer.titleLocal"), body: i18n.t("ads.offer.bodyLocal"), primary: go, dismissed: "later" });
    // How many downloads one video gives comes from the monetization rules, never a number in the text.
    const count = MONETIZATION.rewardedDownloadsPerVideo;
    // The next audiobook chapters, after the free ones: the server's numbers, else the app's rule.
    if (kind === "audio") return this.panel<RewardPromptChoice>({ title: i18n.t("ads.offer.titleAudio"),
      body: i18n.t("ads.offer.bodyAudio", { free: status.audioChaptersFree ?? MONETIZATION.audioChaptersFree, count: status.audioChaptersPerVideo ?? MONETIZATION.audioChaptersPerVideo }),
      primary: go, premium: "premium", dismissed: "later" });
    if (kind === "download") return this.panel<RewardPromptChoice>({ title: i18n.t("ads.offer.titleDownload"), body: i18n.t("ads.offer.bodyDownload", { count }), primary: go, premium: "premium", dismissed: "later" });
    // A new Google Drive link, and below it, small, what is left of the 30-day allowance.
    return this.panel<RewardPromptChoice>({ title: i18n.t("ads.offer.titleLink"), body: i18n.t("ads.offer.bodyLink"), primary: go, premium: "premium", dismissed: "later",
      detail: limit > 0 ? i18n.t("ads.link.left", { left, limit }) : undefined });
  }

  public async limitReached(status: AdCreditStatus): Promise<void> {
    const i18n = I18nManager.shared;
    // The day the oldest link of the 30-day window frees its place, in the language chosen in Lumeo.
    const renews = status.linksRenewAt ? new Date(status.linksRenewAt) : new Date(Date.now() + 30 * 86_400_000);
    const date = new Intl.DateTimeFormat(i18n.getLocale(), { day: "numeric", month: "long" }).format(renews);
    const choice = await this.panel<"premium" | "local" | "close">({ title: i18n.t("ads.limit.title"), body: i18n.t("ads.limit.body", { limit: status.linkLimit ?? 10, date }),
      premium: "premium", secondary: { label: i18n.t("ads.limit.local"), value: "local" }, dismissed: "close" });
    if (choice === "premium") this.leaveFor(this.openPremiumScreen);
    if (choice === "local") this.leaveFor(this.openLocalImport);
  }

  public async notice(notice: RewardNotice): Promise<void> {
    const i18n = I18nManager.shared;
    const text = { notCompleted: i18n.t("ads.video.notCompleted"), unavailable: i18n.t("ads.video.unavailable"), pending: i18n.t("ads.video.pending"), serverFailed: i18n.t("ads.server.failed"), busy: i18n.t("ads.video.busy"), offline: i18n.t("ads.video.offline") }[notice];
    // No video right now: the way without videos is offered; any other notice is only read and closed.
    const choice = await this.panel<"premium" | "close">({ title: "Lumeo", body: text, ...(notice === "unavailable" ? { premium: "premium" as const } : { primary: { label: i18n.t("ui.common.close"), value: "close" as const } }), dismissed: "close" });
    if (choice === "premium") this.leaveFor(this.openPremiumScreen);
  }

  public working(): () => void {
    const dialog = this.dialog(); const panel = dialog.firstElementChild as HTMLElement;
    const text = document.createElement("p"); text.className = "reward-dialog__body"; text.textContent = I18nManager.shared.t("ads.video.loading"); text.setAttribute("role", "status"); panel.append(text);
    dialog.addEventListener("cancel", event => event.preventDefault());
    document.body.append(dialog); dialog.showModal();
    return () => { dialog.close(); dialog.remove(); };
  }

  public openPremium(): void { this.leaveFor(this.openPremiumScreen); }

  /** Another screen asked for from inside a modal (the Google Drive links manager, a details page...):
   *  a modal <dialog> stays in the top layer, above every screen, so the screen would change underneath
   *  it and the button would seem to do nothing. The modals still open are closed first. */
  private leaveFor(open: () => void): void {
    document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach(dialog => dialog.close());
    open();
  }

  private dialog(): HTMLDialogElement {
    const dialog = document.createElement("dialog"); dialog.className = "catalog-genre-dialog reward-dialog";
    const panel = document.createElement("section"); panel.className = "catalog-genre-dialog__panel reward-dialog__panel"; dialog.append(panel);
    return dialog;
  }

  private panel<T>(spec: Panel<T>): Promise<T> {
    const i18n = I18nManager.shared;
    return new Promise(resolve => {
      const dialog = this.dialog(), panel = dialog.firstElementChild as HTMLElement;
      panel.setAttribute("aria-labelledby", "reward-dialog-title");
      let answer = spec.dismissed;
      const choose = (value: T): void => { answer = value; dialog.close(); };
      const head = document.createElement("header"); head.className = "reward-dialog__head";
      const heading = document.createElement("h2"); heading.id = "reward-dialog-title"; heading.className = "reward-dialog__title"; heading.textContent = spec.title;
      const close = document.createElement("button"); close.type = "button"; close.className = "reward-dialog__close"; close.textContent = "×";
      close.setAttribute("aria-label", i18n.t("ads.offer.close"));
      close.addEventListener("click", () => choose(spec.dismissed));
      head.append(heading, close);
      const text = document.createElement("p"); text.className = "reward-dialog__body"; text.textContent = spec.body;
      const buttons = document.createElement("div"); buttons.className = "reward-dialog__actions";
      if (spec.primary) {
        const primary = spec.primary;
        const button = document.createElement("button"); button.type = "button"; button.className = "button button--primary reward-dialog__continue"; button.textContent = primary.label;
        button.addEventListener("click", () => choose(primary.value)); buttons.append(button);
      }
      if (spec.premium !== undefined) {
        const premium = spec.premium;
        const button = document.createElement("button"); button.type = "button"; button.className = "button reward-dialog__premium";
        const label = document.createElement("span"); label.className = "reward-dialog__premium-label";
        const strong = document.createElement("strong"); strong.textContent = i18n.t("ads.offer.premium");
        const note = document.createElement("small"); note.textContent = i18n.t("ads.offer.premiumNote");
        label.append(strong, note); button.append(crownIcon(), label);
        button.addEventListener("click", () => choose(premium)); buttons.append(button);
      }
      if (spec.secondary) {
        const secondary = spec.secondary;
        const button = document.createElement("button"); button.type = "button"; button.className = "button button--secondary"; button.textContent = secondary.label;
        button.addEventListener("click", () => choose(secondary.value)); buttons.append(button);
      }
      panel.append(head, text, buttons);
      if (spec.detail) { const small = document.createElement("p"); small.className = "reward-dialog__detail"; small.textContent = spec.detail; panel.append(small); }
      // Esc and a tap outside the panel close it like the X: never the video.
      dialog.addEventListener("cancel", event => { event.preventDefault(); choose(spec.dismissed); });
      dialog.addEventListener("click", event => { if (event.target === dialog) choose(spec.dismissed); });
      dialog.addEventListener("close", () => { dialog.remove(); resolve(answer); }, { once: true });
      document.body.append(dialog); dialog.showModal();
      // The calm control has the focus: Enter never starts a video by accident.
      close.focus({ preventScroll: true });
    });
  }
}

/** The Premium crown, in the button's own gold. */
function crownIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false"); svg.classList.add("reward-dialog__crown");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", "M3 7.5 7.6 11 12 4.5 16.4 11 21 7.5 19.2 17H4.8L3 7.5Zm1.9 11h14.2v2H4.9v-2Z");
  svg.append(path); return svg;
}
