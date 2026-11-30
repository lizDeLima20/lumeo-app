import { I18nManager } from "../i18n/I18nManager";
import { ContentShare, shareLog, shareTargetsFor, type ContentShareResult, type ShareableContent, type ShareTarget, type ShareTargets } from "../services/ContentShare";
import { ShareLumeo, type ShareOutcome } from "../services/ShareLumeo";

export type ShareSheetChoice = "folder" | "app";
/** How the sheet ended: something was handed to an app ("opened"), or the person closed it. */
export type ShareSheetOutcome = "opened" | "cancelled" | "failed";

export interface ShareSheetActions {
  shareFolder(content: ShareableContent, target: ShareTarget): Promise<ContentShareResult>;
  shareApp(): Promise<ShareOutcome>;
  targets(): Promise<ShareTargets>;
}

const DEFAULT_ACTIONS: ShareSheetActions = {
  shareFolder: (content, target) => ContentShare.shareFolder(content, target),
  shareApp: () => ShareLumeo.share(),
  targets: () => ContentShare.targets(),
};

/**
 * "Share this work", by where it came from: its Google Drive folder (the link the person added, after
 * they authorize it in so many words) and/or a recommendation of Lumeo - then how, in the reader's
 * language (WhatsApp first in pt-BR; WhatsApp, e-mail and messages in English; Android's own choice
 * everywhere). A work from the phone says plainly why its file cannot be sent from here. Lumeo's
 * stored copy of a file is never exported. Nothing is sent until the person picks.
 */
export class ShareSheet {
  private root: HTMLElement | null = null;
  private resolveDone: ((outcome: ShareSheetOutcome) => void) | null = null;
  private returnFocus: HTMLElement | null = null;

  public constructor(private readonly content: ShareableContent, private readonly actions: ShareSheetActions = DEFAULT_ACTIONS) {}

  /** The choices this work really has, in order. */
  public static choices(content: ShareableContent): ShareSheetChoice[] {
    return [...(content.folder ? ["folder" as const] : []), "app"];
  }

  public open(): Promise<ShareSheetOutcome> {
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const i18n = I18nManager.shared;
    const root = document.createElement("div"); root.className = "share-sheet";
    const panel = document.createElement("section"); panel.className = "share-sheet__panel";
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-labelledby", "share-sheet-title");
    const head = document.createElement("header"); head.className = "share-sheet__head";
    if (this.content.cover) { const cover = document.createElement("img"); cover.className = "share-sheet__cover"; cover.src = this.content.cover; cover.alt = ""; head.append(cover); }
    const heading = document.createElement("div"); heading.className = "share-sheet__heading";
    const kind = document.createElement("span"); kind.className = "share-sheet__kind";
    kind.textContent = i18n.t(this.content.kind === "comic" ? "share.kind.comic" : this.content.kind === "audiobook" ? "share.kind.audiobook" : "share.kind.book");
    const title = document.createElement("h2"); title.id = "share-sheet-title"; title.className = "share-sheet__title"; title.textContent = this.content.title;
    heading.append(kind, title);
    const close = document.createElement("button"); close.type = "button"; close.className = "share-sheet__close"; close.setAttribute("aria-label", i18n.t("share.sheet.close")); close.textContent = "×";
    close.addEventListener("click", () => this.finish("cancelled"));
    head.append(heading, close);
    const body = document.createElement("div"); body.className = "share-sheet__body";
    panel.append(head, body); root.append(panel);
    root.addEventListener("click", event => { if (event.target === root) this.finish("cancelled"); });
    root.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); this.finish("cancelled"); } });
    document.body.append(root); this.root = root;
    shareLog("SHEET_OPEN", { kind: this.content.kind, origin: this.content.origin, folder: Boolean(this.content.folder) });
    this.showChoices(body);
    return new Promise(resolve => { this.resolveDone = resolve; });
  }

  private showChoices(body: HTMLElement): void {
    const i18n = I18nManager.shared, content = this.content;
    const question = document.createElement("p"); question.className = "share-sheet__question"; question.textContent = i18n.t("share.sheet.what");
    const list = document.createElement("div"); list.className = "share-sheet__choices";
    for (const choice of ShareSheet.choices(content)) {
      const button = document.createElement("button"); button.type = "button"; button.className = `share-sheet__choice share-sheet__choice--${choice}`; button.dataset.choice = choice;
      const label = document.createElement("strong"), detail = document.createElement("span"); detail.className = "share-sheet__detail";
      if (choice === "folder") { label.textContent = i18n.t("share.sheet.folder"); detail.textContent = i18n.t("share.sheet.folder.detail"); }
      else { label.textContent = i18n.t("share.sheet.app"); detail.textContent = i18n.t("share.sheet.app.detail"); }
      button.append(label, detail);
      button.addEventListener("click", () => void this.choose(choice, body));
      list.append(button);
    }
    const children: HTMLElement[] = [question, list];
    // Why the work itself cannot go from here, in plain words.
    const why = content.origin === "device" ? i18n.t("share.sheet.deviceNote") : content.origin === "drive" && !content.folder ? i18n.t("share.sheet.folderGone") : "";
    if (why) { const note = document.createElement("p"); note.className = "share-sheet__note"; note.textContent = why; children.push(note); }
    body.replaceChildren(...children);
    list.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }

  private async choose(choice: ShareSheetChoice, body: HTMLElement): Promise<void> {
    shareLog("CHOICE", { kind: this.content.kind, choice });
    if (choice === "app") {
      const outcome = await this.actions.shareApp();
      shareLog("RESULT", { kind: this.content.kind, choice: "app", result: outcome });
      if (outcome === "failed") { this.showError("app", "chooser", { outcome: "failed", step: "send" }, body); return; }
      this.finish(outcome === "opened" || outcome === "copied" ? "opened" : "cancelled"); return;
    }
    const granted = await this.authorizeFolder(body);
    shareLog("FOLDER_AUTH", { kind: this.content.kind, granted });
    if (!granted) { this.showChoices(body); return; }
    const targets = shareTargetsFor(I18nManager.shared.locale, await this.actions.targets().catch(() => ({ whatsapp: false, email: false, sms: false })));
    if (targets.length === 1) { await this.send("chooser", body); return; }
    this.showTargets(targets, body);
  }

  /** The person's explicit authorization before any folder link leaves the app. */
  private authorizeFolder(body: HTMLElement): Promise<boolean> {
    const i18n = I18nManager.shared;
    return new Promise(resolve => {
      const box = document.createElement("div"); box.className = "share-sheet__confirm"; box.setAttribute("role", "alertdialog"); box.setAttribute("aria-labelledby", "share-sheet-confirm");
      const heading = document.createElement("h3"); heading.id = "share-sheet-confirm"; heading.textContent = i18n.t("share.folder.confirmTitle");
      const text = document.createElement("p"); text.textContent = i18n.t("share.folder.confirm");
      const actions = document.createElement("div"); actions.className = "share-sheet__actions";
      const no = document.createElement("button"); no.type = "button"; no.className = "button button--secondary"; no.textContent = i18n.t("share.folder.confirmNo");
      const yes = document.createElement("button"); yes.type = "button"; yes.className = "button button--primary"; yes.dataset.confirm = "yes"; yes.textContent = i18n.t("share.folder.confirmYes");
      no.addEventListener("click", () => resolve(false)); yes.addEventListener("click", () => resolve(true));
      actions.append(no, yes); box.append(heading, text, actions); body.replaceChildren(box);
      // The cautious answer has the focus: Enter never authorizes by accident.
      no.focus({ preventScroll: true });
    });
  }

  private showTargets(targets: readonly ShareTarget[], body: HTMLElement): void {
    const i18n = I18nManager.shared;
    const question = document.createElement("p"); question.className = "share-sheet__question"; question.textContent = i18n.t("share.sheet.how");
    const list = document.createElement("div"); list.className = "share-sheet__targets";
    targets.forEach((target, index) => {
      const button = document.createElement("button"); button.type = "button"; button.dataset.target = target;
      button.className = `button ${index === 0 ? "button--primary" : "button--secondary"} share-sheet__target share-sheet__target--${target}`;
      button.textContent = i18n.t(target === "whatsapp" ? "share.via.whatsapp" : target === "email" ? "share.via.email" : target === "sms" ? "share.via.sms" : "share.via.more");
      button.addEventListener("click", () => void this.send(target, body));
      list.append(button);
    });
    body.replaceChildren(question, list);
    list.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }

  private async send(target: ShareTarget, body: HTMLElement): Promise<void> {
    shareLog("TARGET", { kind: this.content.kind, choice: "folder", target });
    const result = await this.actions.shareFolder(this.content, target).catch(() => ({ outcome: "failed" as const, step: "send" as const, code: "UNKNOWN" }));
    if (!this.root) return;
    if (result.outcome === "opened") { this.finish("opened"); return; }
    if (result.outcome === "cancelled") { this.showChoices(body); return; }
    this.showError("folder", target, result, body);
  }

  /** A share that did not go: what happened, in plain words, and the way on - the same choice and app
   *  again, or another choice. The sheet never just closes on a failure. */
  private showError(choice: ShareSheetChoice, target: ShareTarget, result: ContentShareResult, body: HTMLElement): void {
    const i18n = I18nManager.shared;
    const box = document.createElement("div"); box.className = "share-sheet__error"; box.setAttribute("role", "alert"); box.dataset.code = result.code ?? "";
    const message = document.createElement("p"); message.className = "share-sheet__error-text"; message.textContent = ShareSheet.errorMessage(choice, target, result);
    const hint = document.createElement("p"); hint.className = "share-sheet__note"; hint.textContent = i18n.t("share.error.nothingSent");
    const actions = document.createElement("div"); actions.className = "share-sheet__actions";
    const back = document.createElement("button"); back.type = "button"; back.className = "button button--secondary"; back.textContent = i18n.t("share.error.other");
    const retry = document.createElement("button"); retry.type = "button"; retry.className = "button button--primary"; retry.dataset.retry = "yes"; retry.textContent = i18n.t("share.error.retry");
    back.addEventListener("click", () => this.showChoices(body));
    retry.addEventListener("click", () => { shareLog("RETRY", { kind: this.content.kind, choice, target }); void (choice === "app" ? this.choose("app", body) : this.send(target, body)); });
    actions.append(back, retry); box.append(message, hint, actions); body.replaceChildren(box);
    retry.focus({ preventScroll: true });
  }

  /** The friendly words for a failure, from Android's code; the generic one per choice otherwise. */
  public static errorMessage(choice: ShareSheetChoice, target: ShareTarget, result: Pick<ContentShareResult, "code">): string {
    const i18n = I18nManager.shared;
    if (result.code === "NO_TARGET") return i18n.t(target === "chooser" ? "share.error.noApp" : "share.error.noTarget");
    return i18n.t(choice === "folder" ? "share.error.link" : "share.error.app");
  }

  public finish(outcome: ShareSheetOutcome): void {
    this.root?.remove(); this.root = null;
    this.returnFocus?.focus?.({ preventScroll: true });
    const done = this.resolveDone; this.resolveDone = null; done?.(outcome);
  }
}
