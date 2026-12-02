import { pageFileKind } from "../../studio/media/StudioPageImporter";
import { PublicDriveFailure, PublicDriveFiles, type PublicDriveError } from "../../studio/media/PublicDriveFiles";
import type { TranslationKey } from "../../i18n/I18nManager";
import { pickPageFiles } from "./PageImportDialog";
import { button, el, tr } from "./StudioDom";

/** What the files are for: a comic's pages, or a book (EPUB chapters, or illustrated pages). */
export type ImportPurpose = "comic" | "book";

/**
 * "Importar": where the files come from, in one small window with two plain choices:
 * - **Do dispositivo**: the device's picker (PDF, CBZ, CBR, EPUB, pictures);
 * - **De um link do Google Drive**: a file or folder shared as "anyone with the link", read with
 *   Lumeo Web's public key (no Google sign-in, nothing else of the person's Drive is seen).
 * Resolves with the files to import (as if chosen on the device), or an empty list.
 */
export class ImportSourceDialog {
  private dialog: HTMLDialogElement | null = null;
  private job: AbortController | null = null;

  public constructor(private readonly purpose: ImportPurpose, private readonly drive: PublicDriveFiles = new PublicDriveFiles(undefined, file => pageFileKind({ name: file.name, type: file.mimeType }) !== null)) {}

  public open(): Promise<File[]> {
    return new Promise(resolve => {
      let result: File[] = [];
      const dialog = el("dialog", "catalog-genre-dialog studio-visual-dialog studio-source"); this.dialog = dialog;
      const panel = el("section", "catalog-genre-dialog__panel studio-visual-dialog__panel studio-source__panel");
      const head = el("header", "studio-visual-dialog__head");
      head.append(el("h2", "studio-panel__title", tr("studio.source.title")), button("button button--secondary", tr("studio.source.cancel"), () => dialog.close()));
      const status = el("p", "studio-panel__note studio-source__status"); status.setAttribute("role", "status");

      const device = el("section", "studio-source__option");
      const pick = button("button button--primary studio-source__device", tr("studio.source.device"), () => void (async () => {
        const files = await pickPageFiles();
        if (files.length) { result = files; dialog.close(); }
      })());
      device.append(pick, el("p", "studio-panel__note", tr("studio.source.deviceHelp")));

      const drive = el("section", "studio-source__option");
      const link = el("input", "input studio-source__link"); link.type = "url"; link.inputMode = "url"; link.placeholder = "https://drive.google.com/…";
      link.setAttribute("aria-label", tr("studio.source.drive")); link.autocomplete = "off";
      const fetchLink = button("button button--secondary studio-source__fetch", tr("studio.source.driveImport"), () => void run());
      const form = el("form", "studio-source__form");
      form.addEventListener("submit", event => { event.preventDefault(); void run(); });
      form.append(link, fetchLink);
      drive.append(el("h3", "studio-source__title", tr("studio.source.drive")), form, el("p", "studio-panel__note", tr("studio.source.driveHelp")));

      const run = async (): Promise<void> => {
        if (this.job || !link.value.trim()) return;
        const job = new AbortController(); this.job = job;
        pick.disabled = fetchLink.disabled = link.disabled = true;
        status.textContent = tr("studio.source.reading");
        try {
          const listed = await this.drive.list(link.value, job.signal), files: File[] = [];
          for (const [index, file] of listed.entries()) {
            status.textContent = tr("studio.source.downloading", { name: file.name, done: index + 1, total: listed.length });
            files.push(await this.drive.download(file, job.signal));
          }
          result = files; dialog.close();
        } catch (error) {
          if (!job.signal.aborted) status.textContent = ImportSourceDialog.message(error);
        } finally {
          this.job = null;
          if (dialog.open) { pick.disabled = fetchLink.disabled = link.disabled = false; link.focus(); }
        }
      };

      panel.append(head, el("p", "studio-panel__note studio-source__help", tr(this.purpose === "book" ? "studio.source.helpBook" : "studio.source.helpComic")), device, drive, status);
      dialog.append(panel); document.body.append(dialog);
      dialog.addEventListener("close", () => { this.job?.abort(); this.job = null; dialog.remove(); this.dialog = null; resolve(result); }, { once: true });
      dialog.showModal();
      pick.focus();
    });
  }

  public close(): void { this.dialog?.close(); }

  /** A failure in the person's words (the API key and the file ids never appear). */
  public static message(error: unknown): string {
    const code: PublicDriveError = error instanceof PublicDriveFailure ? error.code : "FAILED";
    return tr(`studio.source.error.${code}` as TranslationKey, code === "TOO_LARGE" ? { max: Math.round(PublicDriveFiles.MAX_BYTES / 1024 / 1024) } : undefined);
  }
}
