import { STUDIO_COVER_THEMES, type StudioCoverTheme, type StudioProject } from "../../studio/domain/StudioProject";
import { exportFormats, type StudioExportFormat } from "../../studio/export/StudioExportService";
import { StudioFileSaver } from "../../studio/export/StudioFileSaver";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { button, el, imageErrorText, ImageUrls, labelled, pickImages, tr } from "./StudioDom";
import type { VisualDocument } from "../../studio/visual/VisualDocument";
import { VisualEditorModel } from "../../studio/visual/VisualEditorModel";
import { VisualEditorView } from "./visual/VisualEditorView";
import type { StudioComicPreview, StudioPreviewContext } from "./StudioComicPreview";
import type { LumeoCommunity } from "../../community/LumeoCommunity";
import { StudioUi } from "./StudioUi";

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
  /** The visual (page-by-page) document: loaded once, saved a moment after each change, apart from the project. */
  private visual: Promise<VisualDocument> | null = null;
  private visualTimer: number | null = null;
  private visualSaving: Promise<void> = Promise.resolve();
  private visualEdited = false;
  /** Ctrl+S in the editor: what is pending is saved now. */
  private readonly saveNow = (): void => void this.flush();

  protected constructor(protected readonly project: P, protected readonly studio: LumeoStudio, private readonly onBack: () => void) {}

  protected abstract className(): string;
  protected abstract paintBody(): void;

  /** The reading preferences and theme for "Visualizar no leitor" (set by the Estúdio's screen). */
  private previewContext: StudioPreviewContext | null = null;
  private preview: StudioComicPreview | null = null;
  private exportStatus = el("p", "studio-editor__export-status");
  public setPreviewContext(context: StudioPreviewContext | null): void { this.previewContext = context; }
  /** "Publicar": the signed-in account's Community (null: no Publicar button). */
  private community: (() => Promise<LumeoCommunity>) | null = null;
  public setCommunity(community: (() => Promise<LumeoCommunity>) | null): void { this.community = community; }
  /** A short message under the bar (an import's result, an export's progress). */
  protected notify(text: string): void { this.exportStatus.textContent = text; }

  /** The subclass's own buttons for the bar (the comic's "Importar páginas"). */
  protected barActions(): HTMLElement[] { return []; }
  /** Whether "Visualizar no leitor" applies (a comic: it opens in the comic reader). */
  protected previewable(): boolean { return false; }

  /**
   * The editor as a design tool: one bar on top (back, the title, the save state, and the few actions
   * that matter - Importar, Salvar, Visualizar, Exportar - with the work's details in their own window),
   * and the work below using the whole screen. Phone: the same, the bar wraps.
   */
  public render(): HTMLElement {
    const root = el("section", `studio-editor ${this.className()}`);
    const bar = el("header", "studio-editor__bar");
    this.status.setAttribute("role", "status"); this.status.textContent = tr("studio.project.saved");
    const title = el("input", "input studio-editor__title"); title.value = this.project.title; title.maxLength = 160;
    title.setAttribute("aria-label", tr("studio.project.titleLabel"));
    title.addEventListener("input", () => { const before = this.project.title; this.project.rename(title.value); this.syncCoverText("title", before, this.project.title); this.changed(); this.coverChanged(); });
    const back = button("link-button studio-editor__back", tr("studio.project.back"), this.onBack);
    const actions = el("div", "studio-editor__actions"); actions.setAttribute("role", "toolbar"); actions.setAttribute("aria-label", tr("studio.editor.actions"));
    if (StudioUi.simple) {
      // The Lumeo Web: four plain actions; saving is automatic, the rest is under "Mais".
      root.classList.add("studio-editor--simple");
      actions.append(...this.barActions());
      if (this.previewable()) {
        const view = button("button button--secondary studio-editor__preview", tr("studio.preview.open"), () => void this.openPreview(view));
        view.title = tr("studio.preview.hint"); actions.append(view);
      }
      if (this.community) {
        const publish = button("button button--primary studio-editor__publish", tr("studio.edit.publish"), () => void this.openPublish(publish));
        publish.title = tr("studio.edit.publishHint"); actions.append(publish);
      }
      actions.append(this.moreMenu());
      const head = el("div", "studio-editor__head"); head.append(back, title, this.status);
      this.exportStatus.setAttribute("role", "status");
      bar.append(head, actions, this.exportStatus);
      this.paintBody();
      window.addEventListener("lumeo:studio-save", this.saveNow);
      root.append(bar, this.body);
      return root;
    }
    const save = button("button button--secondary studio-editor__save", tr("studio.editor.save"), () => void this.flush().then(() => { this.status.textContent = tr("studio.project.saved"); }));
    save.title = tr("studio.editor.saveHint");
    actions.append(...this.barActions(), save);
    if (this.previewable()) {
      const view = button("button button--secondary studio-editor__preview", tr("studio.preview.open"), () => void this.openPreview(view));
      view.title = tr("studio.preview.hint");
      actions.append(view);
    }
    actions.append(this.exportMenu(), button("button button--secondary studio-editor__details-button", tr("studio.editor.details"), () => this.openDetails()));
    const head = el("div", "studio-editor__head"); head.append(back, title, this.status);
    this.exportStatus.setAttribute("role", "status");
    bar.append(head, actions, this.exportStatus);
    this.paintBody();
    window.addEventListener("lumeo:studio-save", this.saveNow);
    root.append(bar, this.body);
    return root;
  }

  /** "Detalhes": the author's name and the cover, in their own window (the canvas keeps the screen). */
  private details: HTMLDialogElement | null = null;
  private openDetails(): void {
    if (!this.details) {
      const dialog = el("dialog", "catalog-genre-dialog studio-visual-dialog studio-details");
      const panel = el("section", "catalog-genre-dialog__panel studio-visual-dialog__panel studio-details__panel");
      const head = el("header", "studio-visual-dialog__head");
      head.append(el("h2", "studio-panel__title", tr("studio.editor.details")), button("button button--primary", tr("studio.visual.done"), () => dialog.close()));
      const author = el("input", "input"); author.value = this.project.authorName; author.maxLength = 80; author.placeholder = tr("studio.project.authorPlaceholder");
      author.addEventListener("input", () => { const before = this.project.authorName; this.project.setAuthorName(author.value); this.syncCoverText("author", before, this.project.authorName); this.changed(); this.coverChanged(); });
      panel.append(head, labelled(tr("studio.project.authorLabel"), author), this.coverPanel());
      dialog.append(panel); document.body.append(dialog); this.details = dialog;
    }
    this.details.showModal();
  }

  /** "Visualizar no leitor": the comic exported now (nothing saved on the device) and opened in the comic reader. */
  private async openPreview(trigger: HTMLButtonElement): Promise<void> {
    if (!this.previewContext || trigger.disabled) return;
    trigger.disabled = true; this.exportStatus.textContent = tr("studio.preview.preparing");
    try {
      await this.flush();
      const file = await this.studio.exporter().export(this.project, "pdf", (done, total) => { this.exportStatus.textContent = tr("studio.export.progress", { done, total }); });
      const { StudioComicPreview } = await import("./StudioComicPreview");
      this.preview ??= new StudioComicPreview(this.previewContext);
      this.exportStatus.textContent = "";
      await this.preview.open({ bytes: file.bytes, title: this.project.title.trim() || tr("studio.project.untitled"), author: this.project.authorName.trim() },
        () => { trigger.disabled = false; trigger.focus(); });
    } catch { this.exportStatus.textContent = tr("studio.preview.failed"); trigger.disabled = false; }
  }

  /** Called by the subclass after every edit: saves a moment later, in one write. */
  protected changed(): void {
    this.status.textContent = tr("studio.project.saving");
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; void this.save(); }, StudioEditor.SAVE_DELAY_MS);
  }

  /** Leaving the editor: what is pending is saved now; a project left blank, unnamed and never
   *  edited in the visual editor is not kept. */
  public async close(): Promise<void> {
    window.removeEventListener("lumeo:studio-save", this.saveNow);
    this.preview?.close(); this.preview = null;
    if (this.outsideClick) document.removeEventListener("click", this.outsideClick);
    this.details?.close(); this.details?.remove(); this.details = null;
    if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null; }
    if (this.coverTimer !== null) { window.clearTimeout(this.coverTimer); this.coverTimer = null; }
    this.closeVisual();
    this.urls.dispose();
    await this.saving;
    if (this.visualTimer !== null) { window.clearTimeout(this.visualTimer); this.visualTimer = null; await this.saveVisual(); }
    await this.visualSaving;
    if (this.untouched() && !this.visualEdited && !(await this.studio.visual.find(this.project.id).catch(() => null))) { await this.studio.delete(this.project.id); return; }
    await this.save();
  }

  /** Saves now whatever is waiting for the short delay (Ctrl+S). */
  private async flush(): Promise<void> {
    if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null; await this.save(); }
    if (this.visualTimer !== null) { window.clearTimeout(this.visualTimer); this.visualTimer = null; await this.saveVisual(); }
    await Promise.all([this.saving, this.visualSaving]);
  }

  /** The subclass's visual view, closed with the editor. */
  protected closeVisual(): void { /* ComicEditor closes its pages editor */ }

  /** The project's visual document (built from the project the first time). */
  protected visualDocument(): Promise<VisualDocument> {
    this.visual ??= this.studio.visual.load(this.project, { untitled: tr("studio.project.untitled") });
    return this.visual;
  }

  /** A change in the visual editor: kept as the current document, saved a moment later. */
  protected visualChanged(document: VisualDocument): void {
    this.visual = Promise.resolve(document); this.visualEdited = true;
    this.status.textContent = tr("studio.project.saving");
    if (this.visualTimer !== null) window.clearTimeout(this.visualTimer);
    this.visualTimer = window.setTimeout(() => { this.visualTimer = null; void this.saveVisual(); }, StudioEditor.SAVE_DELAY_MS);
    this.coverChanged();
  }

  private async saveVisual(): Promise<void> {
    if (!this.visual) return;
    const document = await this.visual;
    this.visualSaving = this.visualSaving.then(() => this.studio.visual.save(document))
      .then(() => { this.status.textContent = tr("studio.project.saved"); })
      .catch(() => { this.status.textContent = tr("studio.project.saveFailed"); });
    return this.visualSaving;
  }

  /** The cover's title/author texts follow the fields, while they still say what the fields said. */
  private syncCoverText(name: "title" | "author", before: string, after: string): void {
    void this.studio.visual.find(this.project.id).then(stored => {
      if (!stored) return;
      void this.visualDocument().then(document => {
        const element = document.cover.elements.find(item => item.name === name);
        if (element && element.type === "text" && element.text === before) { element.text = after; this.visualChanged(document); }
      });
    }).catch(() => undefined);
  }

  /** "Editar capa": the cover in the visual editor, in its own window; what changes is saved as it goes. */
  private async openCoverEditor(): Promise<void> {
    const current = await this.visualDocument();
    const model = new VisualEditorModel(JSON.parse(JSON.stringify(current)) as VisualDocument, "cover");
    const dialog = el("dialog", "catalog-genre-dialog studio-visual-dialog"), panel = el("section", "catalog-genre-dialog__panel studio-visual-dialog__panel");
    const view = new VisualEditorView(model, this.studio, () => { void this.visualDocument().then(latest => { latest.cover = model.document.cover; this.visualChanged(latest); this.hideCoverControls(); }); });
    const head = el("header", "studio-visual-dialog__head");
    head.append(el("h2", "studio-panel__title", tr("studio.visual.editCover")), button("button button--primary", tr("studio.visual.done"), () => dialog.close()));
    panel.append(head, view.render()); dialog.append(panel);
    dialog.addEventListener("close", () => { view.destroy(); dialog.remove(); this.coverChanged(0); }, { once: true });
    document.body.append(dialog); dialog.showModal();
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
  private coverControls: HTMLElement | null = null;
  private hideCoverControls(): void { if (this.coverControls) this.coverControls.hidden = true; }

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
    const edit = button("button button--primary studio-cover__edit", tr("studio.visual.editCover"), () => void this.openCoverEditor());
    const controls = el("div", "studio-cover__controls");
    controls.append(labelled(tr("studio.cover.theme"), theme), titleToggle, actions, note);
    this.coverControls = controls;
    const side = el("div", "studio-cover__side"); side.append(edit, controls);
    const layout = el("div", "studio-cover__layout"); layout.append(this.coverPreview, side);
    // Once the cover was edited in the visual editor, these quick settings no longer apply.
    void this.studio.visual.find(this.project.id).then(found => { if (found) this.hideCoverControls(); }).catch(() => undefined);
    box.append(layout);
    this.coverChanged(0);
    return box;
  }

  /** The cover preview, drawn again a moment after the last change (only once its window was opened). */
  private coverChanged(delay = 450): void {
    if (!this.coverControls) return;
    if (this.coverTimer !== null) window.clearTimeout(this.coverTimer);
    this.coverTimer = window.setTimeout(() => void (async () => {
      this.coverTimer = null;
      const image = await this.studio.exporter().cover(this.project).catch(() => null);
      if (image) this.coverPreview.src = this.urls.forBytes("cover", image.bytes, "image/jpeg");
    })(), delay);
  }

  /** "Publicar": the work's card, its file (sent to the author's Drive, or a link) and moderation. */
  private async openPublish(trigger: HTMLButtonElement): Promise<void> {
    if (!this.community || trigger.disabled) return;
    trigger.disabled = true;
    try {
      const [community, { StudioPublishDialog }] = await Promise.all([this.community(), import("./StudioPublishDialog")]);
      await this.flush();
      const project = this.project;
      await new StudioPublishDialog(community, {
        // The automatic "HQ sem título" is not a title: the author writes the real one.
        kind: project.kind, title: this.untouchedTitle() ? "" : project.title.trim(), formats: exportFormats(project),
        source: {
          projectId: project.id,
          export: async (format, onProgress) => { await this.flush(); return this.studio.exporter().export(project, format, onProgress); },
          cover: () => this.studio.exporter().cover(project),
        },
      }).open();
    } catch { this.exportStatus.textContent = tr("studio.publish.unavailable"); }
    finally { trigger.disabled = false; trigger.focus(); }
  }

  /** "Mais" (the Lumeo Web): save now, export in each format, the work's details and cover. */
  private moreMenu(): HTMLElement {
    const menu = el("details", "studio-menu studio-more");
    const summary = el("summary", "button button--secondary studio-menu__button", tr("studio.edit.more"));
    summary.setAttribute("aria-label", tr("studio.edit.menu"));
    const list = el("div", "studio-menu__list"); list.setAttribute("role", "menu");
    const item = (text: string, run: () => void): HTMLButtonElement => { const entry = button("studio-menu__item", text, () => { menu.open = false; run(); }); entry.setAttribute("role", "menuitem"); return entry; };
    list.append(item(tr("studio.edit.saveNow"), () => void this.flush().then(() => { this.status.textContent = tr("studio.project.saved"); })));
    const buttons: HTMLButtonElement[] = [];
    exportFormats(this.project).forEach(format => {
      const entry = item(tr("studio.export.as", { format: format.toUpperCase() }), () => void this.exportAs(format, buttons));
      entry.dataset.format = format; buttons.push(entry); list.append(entry);
    });
    list.append(item(tr("studio.editor.details"), () => this.openDetails()));
    this.outsideClick = event => { if (menu.open && !menu.contains(event.target as Node)) menu.open = false; };
    document.addEventListener("click", this.outsideClick);
    menu.addEventListener("keydown", event => { if (event.key === "Escape" && menu.open) { menu.open = false; summary.focus(); event.stopPropagation(); } });
    menu.append(summary, list);
    return menu;
  }

  /** Exports the work in a format and saves the file on the device. */
  private async exportAs(format: StudioExportFormat, buttons: readonly HTMLButtonElement[]): Promise<void> {
    buttons.forEach(item => { item.disabled = true; });
    this.exportStatus.textContent = tr("studio.export.working");
    try {
      await this.flush();
      const file = await this.studio.exporter().export(this.project, format, (done, total) => { this.exportStatus.textContent = tr("studio.export.progress", { done, total }); });
      const outcome = await new StudioFileSaver().save(file);
      this.exportStatus.textContent = outcome === "failed" ? tr("studio.export.failed") : tr("studio.export.done", { name: file.name });
    } catch { this.exportStatus.textContent = tr("studio.export.failed"); }
    finally { buttons.forEach(item => { item.disabled = false; }); }
  }

  /** "Exportar": a small menu with the formats of this kind of work (PDF, EPUB, CBZ); the file is saved on the device. */
  private outsideClick: ((event: MouseEvent) => void) | null = null;
  private exportMenu(): HTMLElement {
    const menu = el("details", "studio-menu studio-export");
    const summary = el("summary", "button button--primary studio-menu__button", tr("studio.export.title"));
    const list = el("div", "studio-menu__list"); list.setAttribute("role", "menu");
    list.append(el("p", "studio-menu__note", tr("studio.export.help")));
    const buttons: HTMLButtonElement[] = [];
    const run = (format: StudioExportFormat): void => void (async () => {
      menu.open = false;
      buttons.forEach(item => { item.disabled = true; });
      this.exportStatus.textContent = tr("studio.export.working");
      try {
        await this.flush();
        const file = await this.studio.exporter().export(this.project, format, (done, total) => { this.exportStatus.textContent = tr("studio.export.progress", { done, total }); });
        const outcome = await new StudioFileSaver().save(file);
        this.exportStatus.textContent = outcome === "failed" ? tr("studio.export.failed") : tr("studio.export.done", { name: file.name });
      } catch { this.exportStatus.textContent = tr("studio.export.failed"); }
      finally { buttons.forEach(item => { item.disabled = false; }); }
    })();
    exportFormats(this.project).forEach(format => {
      const item = button("studio-menu__item", tr("studio.export.as", { format: format.toUpperCase() }), () => run(format));
      item.setAttribute("role", "menuitem"); item.dataset.format = format; buttons.push(item); list.append(item);
    });
    // A click anywhere else, or Esc, closes the menu.
    this.outsideClick = event => { if (menu.open && !menu.contains(event.target as Node)) menu.open = false; };
    document.addEventListener("click", this.outsideClick);
    menu.addEventListener("keydown", event => { if (event.key === "Escape" && menu.open) { menu.open = false; summary.focus(); event.stopPropagation(); } });
    menu.append(summary, list);
    return menu;
  }

  /** Still the automatic name ("HQ sem título", "Livro sem título"). */
  private untouchedTitle(): boolean {
    const title = this.project.title.trim();
    return !title || title === tr(this.project.kind === "comic" ? "studio.project.untitledComic" : "studio.project.untitledBook");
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
