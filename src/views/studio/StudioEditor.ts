import { STUDIO_COVER_THEMES, type StudioCoverTheme, type StudioProject } from "../../studio/domain/StudioProject";
import { exportFormats, type StudioExportFormat } from "../../studio/export/StudioExportService";
import { StudioFileSaver } from "../../studio/export/StudioFileSaver";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { button, el, imageErrorText, ImageUrls, labelled, pickImages, tr } from "./StudioDom";

const THEME_KEYS: Readonly<Record<StudioCoverTheme, "studio.cover.theme.night" | "studio.cover.theme.sunset" | "studio.cover.theme.forest" | "studio.cover.theme.paper">> = {
  night: "studio.cover.theme.night", sunset: "studio.cover.theme.sunset", forest: "studio.cover.theme.forest", paper: "studio.cover.theme.paper",
};

/**
 * What both editors share: the bar with "‹ Estúdio" and the save state, the title and the
 * author's name, saving a moment after each change (and right away when leaving), the cover and
 * the export to PDF, EPUB or CBZ. A subclass draws only its own content (chapters, or pages).
 */
export abstract class StudioEditor<P extends StudioProject> {
  private static readonly SAVE_DELAY_MS = 700;
  private timer: number | null = null;
  private saving: Promise<void> = Promise.resolve();
  private readonly status = el("span", "studio-editor__saved");
  private coverTimer: number | null = null;
  protected readonly body = el("div", "studio-editor__body");
  protected readonly urls = new ImageUrls();

  protected constructor(protected readonly project: P, protected readonly studio: LumeoStudio, private readonly onBack: () => void) {}

  protected abstract className(): string;
  protected abstract paintBody(): void;

  public render(): HTMLElement {
    const root = el("section", `studio-editor ${this.className()}`);
    const bar = el("header", "studio-editor__bar");
    this.status.setAttribute("role", "status"); this.status.textContent = tr("studio.project.saved");
    bar.append(button("link-button studio-editor__back", tr("studio.project.back"), this.onBack), this.status);
    const title = el("input", "input studio-editor__title"); title.value = this.project.title; title.maxLength = 160;
    title.addEventListener("input", () => { this.project.rename(title.value); this.changed(); this.coverChanged(); });
    const author = el("input", "input"); author.value = this.project.authorName; author.maxLength = 80; author.placeholder = tr("studio.project.authorPlaceholder");
    author.addEventListener("input", () => { this.project.setAuthorName(author.value); this.changed(); this.coverChanged(); });
    this.paintBody();
    root.append(bar, labelled(tr("studio.project.titleLabel"), title, "studio-field studio-editor__title-field"), labelled(tr("studio.project.authorLabel"), author),
      this.body, this.coverPanel(), this.exportPanel());
    return root;
  }

  /** Called by the subclass after every edit: saves a moment later, in one write. */
  protected changed(): void {
    this.status.textContent = tr("studio.project.saving");
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; void this.save(); }, StudioEditor.SAVE_DELAY_MS);
  }

  /** Leaving the editor: what is pending is saved now; a project left blank and unnamed is not kept. */
  public async close(): Promise<void> {
    if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null; }
    if (this.coverTimer !== null) { window.clearTimeout(this.coverTimer); this.coverTimer = null; }
    this.urls.dispose();
    await this.saving;
    if (this.untouched()) { await this.studio.delete(this.project.id); return; }
    await this.save();
  }

  /** Images chosen on the device, brought into the Studio; a refused one says why in `note`. */
  protected async importImages(multiple: boolean, note: HTMLElement): Promise<string[]> {
    const files = await pickImages(multiple), ids: string[] = [];
    for (const file of files) {
      try { ids.push(await this.studio.importer.import(file)); }
      catch (error) { note.textContent = imageErrorText(error); }
    }
    return ids;
  }

  private coverPreview = el("img", "studio-cover__preview");

  private coverPanel(): HTMLElement {
    const box = el("section", "studio-panel studio-cover");
    box.append(el("h2", "studio-panel__title", tr("studio.cover.title")));
    this.coverPreview.alt = tr("studio.cover.previewAlt");
    const note = el("p", "studio-panel__note"); note.setAttribute("role", "status");
    const theme = el("select", "input");
    STUDIO_COVER_THEMES.forEach(value => { const option = el("option", undefined, tr(THEME_KEYS[value])); option.value = value; option.selected = value === this.project.cover.theme; theme.append(option); });
    theme.addEventListener("change", () => { this.project.setCover({ theme: theme.value as StudioCoverTheme }); this.changed(); this.coverChanged(); });
    const showTitle = el("input"); showTitle.type = "checkbox"; showTitle.checked = this.project.cover.showTitle;
    showTitle.addEventListener("change", () => { this.project.setCover({ showTitle: showTitle.checked }); this.changed(); this.coverChanged(); });
    const titleToggle = el("label", "studio-check"); titleToggle.append(showTitle, el("span", undefined, tr("studio.cover.showTitle")));
    const remove = button("button button--secondary", tr("studio.cover.removeImage"), () => { this.project.setCover({ imageId: null }); remove.hidden = true; this.changed(); this.coverChanged(); });
    remove.hidden = !this.project.cover.imageId;
    const pick = button("button button--secondary", tr("studio.cover.pickImage"), () => void (async () => {
      note.textContent = "";
      const [id] = await this.importImages(false, note);
      if (id) { this.project.setCover({ imageId: id }); remove.hidden = false; this.changed(); this.coverChanged(); }
    })());
    const actions = el("div", "studio-panel__actions"); actions.append(pick, remove);
    const controls = el("div", "studio-cover__controls");
    controls.append(labelled(tr("studio.cover.theme"), theme), titleToggle, actions, note);
    const layout = el("div", "studio-cover__layout"); layout.append(this.coverPreview, controls);
    box.append(layout);
    this.coverChanged(0);
    return box;
  }

  /** The cover preview, drawn again a moment after the last change. */
  private coverChanged(delay = 450): void {
    if (this.coverTimer !== null) window.clearTimeout(this.coverTimer);
    this.coverTimer = window.setTimeout(() => void (async () => {
      this.coverTimer = null;
      const image = await this.studio.exporter().cover(this.project).catch(() => null);
      if (image) this.coverPreview.src = this.urls.forBytes("cover", image.bytes, "image/jpeg");
    })(), delay);
  }

  private exportPanel(): HTMLElement {
    const box = el("section", "studio-panel studio-export");
    box.append(el("h2", "studio-panel__title", tr("studio.export.title")), el("p", "studio-panel__note", tr("studio.export.help")));
    const status = el("p", "studio-panel__note studio-export__status"); status.setAttribute("role", "status");
    const actions = el("div", "studio-panel__actions");
    const buttons: HTMLButtonElement[] = [];
    const run = (format: StudioExportFormat): void => void (async () => {
      buttons.forEach(item => { item.disabled = true; });
      status.textContent = tr("studio.export.working");
      try {
        await this.saving;
        const file = await this.studio.exporter().export(this.project, format, (done, total) => { status.textContent = tr("studio.export.progress", { done, total }); });
        const outcome = await new StudioFileSaver().save(file);
        status.textContent = outcome === "failed" ? tr("studio.export.failed") : tr("studio.export.done", { name: file.name });
      } catch { status.textContent = tr("studio.export.failed"); }
      finally { buttons.forEach(item => { item.disabled = false; }); }
    })();
    exportFormats(this.project).forEach(format => { const item = button("button button--primary", format.toUpperCase(), () => run(format)); item.setAttribute("aria-label", tr("studio.export.as", { format: format.toUpperCase() })); buttons.push(item); actions.append(item); });
    box.append(actions, status);
    return box;
  }

  /** Nothing written and still the "untitled" name: a project opened by mistake. One that was only named is kept. */
  private untouched(): boolean {
    const title = this.project.title.trim();
    return this.project.isBlank() && (!title || title === tr(this.project.kind === "comic" ? "studio.project.untitledComic" : "studio.project.untitledBook"));
  }

  private save(): Promise<void> {
    this.saving = this.saving.then(() => this.studio.projects.save(this.project))
      .then(() => { this.status.textContent = tr("studio.project.saved"); })
      .catch(() => { this.status.textContent = tr("studio.project.saveFailed"); });
    return this.saving;
  }
}
