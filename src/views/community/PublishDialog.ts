import type { TranslationKey } from "../../i18n/I18nManager";
import { reviewNoteText } from "./CommunityDom";
import { I18nManager } from "../../i18n/I18nManager";
import { AuthorDriveFailure, driveImageUrl, parseWorkLink } from "../../community/AuthorDrive";
import { AI_USAGES, COMMUNITY_GENRES, type AiUsage, type CommunityWork, type WorkDraft, type WorkFormat, type WorkKind } from "../../community/CommunityTypes";
import { LumeoCommunity } from "../../community/LumeoCommunity";
import type { StudioProject } from "../../studio/domain/StudioProject";
import { exportFormats, type StudioExportFormat } from "../../studio/export/StudioExportService";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { STUDIO_IMAGE_TYPES } from "../../studio/media/StudioImageImporter";
import { pickImages } from "../studio/StudioDom";
import { aiLabel, button, communityErrorText, cover, el, genreLabel, labelled, openDialog, statusChip, tr } from "./CommunityDom";

export interface PublishTarget {
  readonly kind: WorkKind;
  /** The Studio project it comes from (its cover and file can be sent to Drive from here). */
  readonly project: StudioProject | null;
  /** The Community work already made from it, if any. */
  readonly work: CommunityWork | null;
}

const LANGUAGES = ["pt-BR", "pt-PT", "en-US", "es"] as const;

/**
 * "Publicar na Comunidade": the work's card (title, synopsis, genre, language, how it was made),
 * its cover and its file, then "Salvar rascunho" or "Enviar para revisão". The file and the cover
 * go to the author's own Google Drive (exported from the Studio, with the author's authorization)
 * or come as a shareable Drive link pasted by hand. Nothing becomes public here: a moderator
 * reviews every work first. Resolves with the work as saved, or null.
 */
export function openPublishDialog(community: LumeoCommunity, studio: LumeoStudio, target: PublishTarget): Promise<CommunityWork | null> {
  let result: CommunityWork | null = target.work;
  const work = target.work, project = target.project;
  return openDialog(tr(work ? "community.publish.editTitle" : "community.publish.title"), (panel, close) => {
    let coverUrl = work?.coverUrl ?? null, driveUrl = work?.driveUrl ?? null, format: WorkFormat | null = work?.format ?? null;
    // "Lumeo — Meu Feed": books in Meus Livros, comics in Minhas HQs (docs/STUDIO_COMMUNITY_SPEC.md §3).
    const folder = target.kind === "comic" ? "publicComics" as const : "publicBooks" as const;
    const coverFileId = (url: string | null): string | null => { try { return url ? new URL(url).searchParams.get("id") : null; } catch { return null; } };
    const status = el("p", "community-status"); status.setAttribute("role", "status");
    const busy = (on: boolean): void => { panel.querySelectorAll("button").forEach(item => { (item as HTMLButtonElement).disabled = on; }); };

    if (work) { const row = el("div", "community-dialog__actions"); row.append(statusChip(work.status)); if (work.reviewNote) row.append(el("span", "community-dialog__help", tr("community.reviewNote", { note: reviewNoteText(work.reviewNote) }))); panel.append(row); }
    if (work?.status === "published") panel.append(el("p", "community-dialog__warning", tr("community.publish.reReview")));

    const title = el("input", "input"); title.maxLength = 120; title.value = work?.title ?? project?.title ?? "";
    const synopsis = el("textarea", "input"); synopsis.rows = 5; synopsis.maxLength = 2000; synopsis.value = work?.synopsis ?? ""; synopsis.placeholder = tr("community.publish.synopsisHelp");
    const genre = el("select", "input");
    const blank = el("option", undefined, tr("community.publish.chooseGenre")); blank.value = ""; genre.append(blank);
    COMMUNITY_GENRES.forEach(value => { const option = el("option", undefined, genreLabel(value)); option.value = value; option.selected = work?.genre === value; genre.append(option); });
    const language = el("select", "input");
    LANGUAGES.forEach(value => { const option = el("option", undefined, tr(`community.language.${value}` as TranslationKey)); option.value = value; option.selected = (work?.language ?? I18nManager.shared.getLocale()) === value; language.append(option); });

    // How the work was made: declared by the author, shown to readers.
    let ai: AiUsage = work?.aiUsage ?? "none";
    const aiSet = el("fieldset", "studio-choice"); aiSet.append(el("legend", "studio-field__label", tr("community.ai.question")));
    AI_USAGES.forEach(value => {
      const label = el("label", "studio-choice__option"), input = el("input"); input.type = "radio"; input.name = "community-ai"; input.value = value; input.checked = value === ai;
      input.addEventListener("change", () => { if (input.checked) ai = value; });
      label.append(input, el("span", undefined, aiLabel(value))); aiSet.append(label);
    });
    const aiNotes = el("input", "input"); aiNotes.maxLength = 500; aiNotes.value = work?.aiNotes ?? ""; aiNotes.placeholder = tr("community.ai.notesPlaceholder");

    // The cover: from the Studio, or an image of the device, sent to the author's Drive.
    const coverBox = el("div", "community-publish__cover");
    const paintCover = (): void => { coverBox.replaceChildren(cover({ coverUrl, title: title.value || "—" }, "community-cover community-publish__cover-image")); };
    const coverActions = el("div", "community-dialog__actions");
    const sendCover = async (name: string, type: string, bytes: Uint8Array): Promise<void> => {
      busy(true); status.textContent = tr("community.drive.sending");
      try {
        if (!community.drive) throw new AuthorDriveFailure("DRIVE_NOT_AVAILABLE");
        const upload = await community.drive.publish(name, type, bytes, { folder, role: "workCover", ...(coverFileId(coverUrl) ? { replaceFileId: coverFileId(coverUrl)! } : {}) });
        coverUrl = driveImageUrl(upload.fileId); status.textContent = tr("community.drive.coverSent"); paintCover(); }
      catch (error) { status.textContent = communityErrorText(error); }
      finally { busy(false); }
    };
    if (project) coverActions.append(button("button button--secondary", tr("community.publish.studioCover"), () => void (async () => {
      const image = await studio.exporter().cover(project).catch(() => null);
      if (image) await sendCover("capa-lumeo.jpg", "image/jpeg", image.bytes); else status.textContent = tr("community.error.generic");
    })()));
    coverActions.append(button("button button--secondary", tr("community.publish.pickCover"), () => void (async () => {
      const [file] = await pickImages(false);
      if (!file) return;
      if (!STUDIO_IMAGE_TYPES.includes(file.type) || file.size > 10 * 1024 * 1024) { status.textContent = tr("studio.image.unsupported"); return; }
      await sendCover(`capa-lumeo.${file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"}`, file.type, new Uint8Array(await file.arrayBuffer()));
    })()));

    // The file: exported to the author's Drive from the Studio, or a link pasted by hand.
    const fileBox = el("div", "community-publish__file");
    const current = el("p", "community-dialog__help");
    const paintFile = (): void => { current.textContent = driveUrl ? tr("community.publish.fileLinked", { format: (format ?? "").toUpperCase() || "Drive" }) : tr("community.publish.noFile"); };
    const link = el("input", "input"); link.type = "url"; link.placeholder = "https://drive.google.com/file/d/…"; link.value = driveUrl ?? "";
    const useLink = button("button button--secondary", tr("community.publish.useLink"), () => {
      try { const parsed = parseWorkLink(link.value); driveUrl = parsed.url; format = parsed.kind === "folder" ? "folder" : format; status.textContent = ""; paintFile(); }
      catch (error) { status.textContent = communityErrorText(error); }
    });
    fileBox.append(current);
    if (project) {
      const formats = el("select", "input");
      exportFormats(project).forEach(value => { const option = el("option", undefined, value.toUpperCase()); option.value = value; formats.append(option); });
      const exportButton = button("button button--primary", tr("community.publish.exportToDrive"), () => void (async () => {
        busy(true);
        try {
          await studio.idle();
          const chosen = formats.value as StudioExportFormat;
          const file = await studio.exporter().export(project, chosen, (done, total) => { status.textContent = tr("studio.export.progress", { done, total }); });
          status.textContent = tr("community.drive.sending");
          if (!community.drive) throw new AuthorDriveFailure("DRIVE_NOT_AVAILABLE");
          const previous = driveUrl ? (() => { try { const link = parseWorkLink(driveUrl!); return link.kind === "file" ? link.id : null; } catch { return null; } })() : null;
          const upload = await community.drive.publish(file.name, file.mimeType, file.bytes, { folder, role: "workFile", ...(previous ? { replaceFileId: previous } : {}) });
          driveUrl = upload.viewUrl; format = chosen; link.value = driveUrl; status.textContent = tr("community.drive.fileSent"); paintFile();
        } catch (error) { status.textContent = communityErrorText(error); }
        finally { busy(false); }
      })());
      const row = el("div", "community-dialog__actions"); row.append(labelled(tr("community.publish.format"), formats), exportButton);
      fileBox.append(row);
      if (!LumeoCommunity.driveAvailable) { exportButton.disabled = true; fileBox.append(el("p", "community-dialog__help", tr("community.drive.unavailable"))); }
    }
    const linkRow = el("div", "community-dialog__actions"); linkRow.append(labelled(tr("community.publish.pasteLink"), link), useLink);
    fileBox.append(linkRow, el("p", "community-dialog__help", tr("community.publish.linkHelp")));

    const draft = (): WorkDraft => ({ id: result?.id, kind: target.kind, title: title.value, synopsis: synopsis.value, genre: genre.value, language: language.value,
      coverUrl, driveUrl, format, aiUsage: ai, aiNotes: aiNotes.value });
    const save = async (submit: boolean): Promise<void> => {
      busy(true); status.textContent = tr("community.saving");
      try {
        let saved = await community.api.saveWork(draft());
        if (submit && (saved.status === "draft" || saved.status === "rejected")) saved = await community.api.submit(saved.id);
        result = saved;
        if (project) await community.link(project.id, saved.id);
        status.textContent = tr(saved.status === "pending" ? "community.publish.sentForReview" : "community.publish.savedDraft");
        window.setTimeout(close, 1100);
      } catch (error) { status.textContent = communityErrorText(error); busy(false); }
    };
    const actions = el("div", "community-dialog__actions");
    actions.append(button("button button--secondary", tr("community.publish.saveDraft"), () => void save(false)), button("button button--primary", tr("community.publish.submit"), () => void save(true)));
    if (work && work.status !== "draft") actions.append(button("link-button", tr("community.publish.withdraw"), () => void (async () => {
      busy(true); try { result = await community.api.withdraw(work.id); close(); } catch (error) { status.textContent = communityErrorText(error); busy(false); }
    })()));
    if (work) actions.append(button("link-button community-danger", tr("community.publish.delete"), () => void (async () => {
      if (!window.confirm(tr("community.publish.deleteConfirm"))) return;
      busy(true);
      try { await community.api.deleteWork(work.id); if (project) await community.link(project.id, null); result = null; close(); }
      catch (error) { status.textContent = communityErrorText(error); busy(false); }
    })()));

    title.addEventListener("input", paintCover);
    paintCover(); paintFile();
    panel.append(el("p", "community-dialog__help", tr("community.publish.help")),
      labelled(tr("community.field.title"), title), labelled(tr("community.field.synopsis"), synopsis),
      labelled(tr("community.field.genre"), genre), labelled(tr("community.field.language"), language),
      el("h3", "community-dialog__subtitle", tr("community.field.cover")), coverBox, coverActions,
      el("h3", "community-dialog__subtitle", tr("community.field.file")), fileBox,
      aiSet, labelled(tr("community.ai.notes"), aiNotes), status, actions);
  }, "community-publish").then(() => result);
}
