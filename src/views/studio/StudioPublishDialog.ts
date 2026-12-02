import { AI_USAGES, COMMUNITY_GENRES, type AiUsage, type CommunityWork, type WorkKind } from "../../community/CommunityTypes";
import { LumeoCommunity } from "../../community/LumeoCommunity";
import { I18nManager, type TranslationKey } from "../../i18n/I18nManager";
import type { StudioExportFormat } from "../../studio/export/StudioExportService";
import { PublicDriveFiles } from "../../studio/media/PublicDriveFiles";
import { PublishProblemError, StudioPublication, type PublishCommunity, type PublishFile, type PublishSource, type PublishStep } from "../../studio/publish/StudioPublication";
import { aiLabel, communityErrorText, genreLabel } from "../community/CommunityDom";
import { button, el, labelled, tr } from "./StudioDom";

const LANGUAGES = ["pt-BR", "pt-PT", "en-US", "es"] as const;

/** What is published: a Studio project (its file can be sent to Drive), or a finished work by its link. */
export interface PublishSubject {
  readonly kind: WorkKind | null;
  readonly title: string;
  readonly source: PublishSource | null;
  readonly formats: readonly StudioExportFormat[];
}

/**
 * "Publicar" in the Estúdio: one short form in three numbered parts.
 * 1. Sobre a obra: title, synopsis, genre, language and how it was made (AI).
 * 2. Arquivo da obra: "Enviar automaticamente para o meu Google Drive" (a Studio work; the Lumeo
 *    creates "Lumeo — Meu Feed", uploads, shares it for reading and makes the link) or "Já tenho o
 *    link" (a link pasted by hand, checked with the public key, no Google sign-in).
 * 3. Enviar para moderação.
 * Resolves with the work sent, or null when the author closes it.
 */
export class StudioPublishDialog {
  public constructor(private readonly community: LumeoCommunity, private readonly subject: PublishSubject,
    private readonly drive: Pick<PublicDriveFiles, "check"> = new PublicDriveFiles()) {}

  /** The Community as publishing sees it: the author's Drive only where Google's sign-in for it is configured here. */
  private port(): PublishCommunity {
    const community = this.community;
    return { api: community.api, drive: LumeoCommunity.driveAvailable ? community.drive : null, workOf: id => community.workOf(id), link: (project, work) => community.link(project, work) };
  }

  public open(): Promise<CommunityWork | null> {
    return new Promise(resolve => {
      let sent: CommunityWork | null = null;
      const subject = this.subject;
      const dialog = el("dialog", "catalog-genre-dialog studio-visual-dialog studio-publish");
      const form = el("form", "catalog-genre-dialog__panel studio-visual-dialog__panel studio-publish__panel");
      const head = el("header", "studio-visual-dialog__head");
      head.append(el("h2", "studio-panel__title", tr("studio.publish.title")), button("button button--secondary", tr("studio.publish.close"), () => dialog.close()));
      const status = el("p", "studio-publish__status"); status.setAttribute("role", "status");

      // 1. About the work.
      const about = el("fieldset", "studio-publish__part"); about.append(el("legend", "studio-publish__legend", tr("studio.publish.about")));
      let kind: WorkKind = subject.kind ?? "comic";
      if (!subject.kind) {
        const kinds = el("div", "studio-publish__choices"); kinds.setAttribute("role", "radiogroup"); kinds.setAttribute("aria-label", tr("studio.publish.kind"));
        for (const [value, key] of [["comic", "studio.hub.kindComic"], ["book", "studio.hub.kindBook"]] as const) {
          const label = el("label", "studio-choice__option"), input = el("input"); input.type = "radio"; input.name = "studio-publish-kind"; input.value = value; input.checked = value === kind;
          input.addEventListener("change", () => { if (input.checked) kind = value; });
          label.append(input, el("span", undefined, tr(key))); kinds.append(label);
        }
        about.append(labelled(tr("studio.publish.kind"), kinds));
      }
      // Checked by the form itself (StudioPublication.problem), with its own message in the person's language.
      const title = el("input", "input studio-publish__title"); title.maxLength = 120; title.value = subject.title;
      // A first work: the author's pen name (the Community shows works under it).
      const penName = el("input", "input studio-publish__pen-name"); penName.maxLength = 60; penName.value = this.community.viewer.displayName ?? "";
      const penField = labelled(tr("studio.publish.penName"), penName); penField.hidden = true;
      const synopsis = el("textarea", "input"); synopsis.rows = 3; synopsis.maxLength = 2000; synopsis.placeholder = tr("community.publish.synopsisHelp");
      const genre = el("select", "input");
      const blank = el("option", undefined, tr("community.publish.chooseGenre")); blank.value = ""; genre.append(blank);
      COMMUNITY_GENRES.forEach(value => { const option = el("option", undefined, genreLabel(value)); option.value = value; genre.append(option); });
      const language = el("select", "input");
      LANGUAGES.forEach(value => { const option = el("option", undefined, tr(`community.language.${value}` as TranslationKey)); option.value = value; option.selected = I18nManager.shared.getLocale() === value; language.append(option); });
      const ai = el("select", "input");
      AI_USAGES.forEach(value => { const option = el("option", undefined, aiLabel(value)); option.value = value; ai.append(option); });
      const row = el("div", "studio-publish__row"); row.append(labelled(tr("community.field.genre"), genre), labelled(tr("community.field.language"), language));
      about.append(penField, labelled(tr("community.field.title"), title), labelled(tr("community.field.synopsis"), synopsis), row, labelled(tr("community.ai.question"), ai));

      // 2. The file.
      const publication = new StudioPublication(this.port(), kind, subject.source, url => this.drive.check(url));
      const filePart = el("fieldset", "studio-publish__part"); filePart.append(el("legend", "studio-publish__legend", tr("studio.publish.file")));
      let mode: PublishFile["mode"] = publication.canUpload ? "upload" : "link";
      const format = el("select", "input studio-publish__format");
      subject.formats.forEach(value => { const option = el("option", undefined, value.toUpperCase()); option.value = value; format.append(option); });
      const link = el("input", "input studio-publish__link"); link.type = "url"; link.inputMode = "url"; link.placeholder = "https://drive.google.com/file/d/…"; link.autocomplete = "off";
      link.setAttribute("aria-label", tr("studio.publish.link"));
      const coverLink = el("input", "input studio-publish__cover"); coverLink.type = "url"; coverLink.inputMode = "url"; coverLink.placeholder = "https://drive.google.com/file/d/…"; coverLink.autocomplete = "off";
      const option = (value: PublishFile["mode"], label: string, help: string, extra: HTMLElement[], disabled: boolean): HTMLElement => {
        const box = el("label", "studio-publish__option"), input = el("input"); input.type = "radio"; input.name = "studio-publish-file"; input.value = value;
        input.checked = mode === value; input.disabled = disabled;
        input.addEventListener("change", () => { if (input.checked) { mode = value; paint(); } });
        const text = el("span", "studio-publish__option-text"); text.append(el("strong", undefined, label), el("span", "studio-panel__note", help));
        box.append(input, text);
        const wrap = el("div", "studio-publish__choice"); wrap.dataset.mode = value; wrap.append(box, ...extra); return wrap;
      };
      const uploadChoice = subject.source ? option("upload", tr("studio.publish.auto"), publication.canUpload ? tr("studio.publish.autoHelp") : tr("studio.publish.autoUnavailable"),
        [labelled(tr("community.publish.format"), format, "studio-field studio-publish__extra")], !publication.canUpload) : null;
      const linkChoice = option("link", tr("studio.publish.link"), tr("studio.publish.linkHelp"), [link, labelled(tr("studio.publish.coverLink"), coverLink, "studio-field studio-publish__extra")], false);
      const paint = (): void => {
        format.disabled = mode !== "upload"; link.disabled = coverLink.disabled = mode !== "link";
        filePart.querySelectorAll<HTMLElement>(".studio-publish__choice").forEach(item => item.classList.toggle("is-chosen", item.dataset.mode === mode));
      };
      filePart.append(...(uploadChoice ? [uploadChoice] : []), linkChoice);

      // 3. Send.
      const sendPart = el("fieldset", "studio-publish__part"); sendPart.append(el("legend", "studio-publish__legend", tr("studio.publish.send")));
      const submit = el("button", "button button--primary studio-publish__submit", tr("studio.publish.submit")); submit.type = "submit";
      sendPart.append(el("p", "studio-panel__note", tr("studio.publish.help")), submit, status);

      const busy = (on: boolean): void => { form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement | HTMLTextAreaElement>("input, select, button, textarea").forEach(item => { item.disabled = on; }); if (!on) paint(); };
      const stepText = (step: PublishStep): string => step.step === "exporting" ? tr("studio.publish.exporting", { done: step.done, total: step.total }) : tr(`studio.publish.${step.step}` as TranslationKey);
      form.addEventListener("submit", event => {
        event.preventDefault();
        void (async () => {
          const details = { title: title.value, synopsis: synopsis.value, genre: genre.value, language: language.value, aiUsage: ai.value as AiUsage, aiNotes: "", penName: penName.value };
          const file: PublishFile = mode === "upload" ? { mode, format: format.value as StudioExportFormat } : { mode, url: link.value, cover: coverLink.value };
          // The kind chosen for a finished work counts from here.
          const run = subject.kind ? publication : new StudioPublication(this.port(), kind, null, url => this.drive.check(url));
          run.needsAuthor = !penField.hidden;
          const problem = run.problem(details, file);
          if (problem) {
            status.textContent = StudioPublishDialog.problemText(problem);
            ({ missingPenName: penName, missingTitle: title, shortSynopsis: synopsis, missingGenre: genre, missingCover: coverLink, invalidCover: coverLink } as Partial<Record<typeof problem, HTMLElement>>)[problem]?.focus() ?? link.focus();
            return;
          }
          busy(true);
          try {
            const result = await run.publish(details, file, step => { status.textContent = stepText(step); });
            sent = result.work;
            status.textContent = tr("studio.publish.sent") + (result.link === "unknown" ? ` ${tr("studio.publish.linkUnverified")}` : "");
            penField.hidden = true; busy(false); submit.disabled = true;
          } catch (error) {
            status.textContent = error instanceof PublishProblemError ? StudioPublishDialog.problemText(error.problem) : communityErrorText(error) || tr("studio.publish.failed");
            busy(false);
          }
        })();
      });

      form.append(head, about, filePart, sendPart);
      dialog.append(form); document.body.append(dialog);
      dialog.addEventListener("close", () => { dialog.remove(); resolve(sent); }, { once: true });
      paint(); dialog.showModal(); title.focus();
      // No author profile yet: the pen name is asked here, first.
      void this.community.me().then(me => { if (!me.author && dialog.open) { penField.hidden = false; penName.focus(); } }).catch(() => undefined);
    });
  }

  private static problemText(problem: PublishProblemError["problem"]): string {
    const keys: Readonly<Record<PublishProblemError["problem"], TranslationKey>> = {
      missingPenName: "studio.publish.missingPenName",
      missingTitle: "studio.publish.missingTitle", shortSynopsis: "studio.publish.shortSynopsis", missingGenre: "studio.publish.missingGenre", missingLink: "studio.publish.missingLink",
      missingCover: "studio.publish.missingCover", invalidCover: "studio.publish.invalidCover",
      invalidLink: "studio.source.error.INVALID_LINK", linkNotPublic: "studio.publish.linkNotPublic", uploadUnavailable: "studio.publish.autoUnavailable",
    };
    return tr(keys[problem]);
  }
}
