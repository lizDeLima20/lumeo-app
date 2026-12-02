import type { BookProject } from "../../studio/domain/BookProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { VisualEditorModel } from "../../studio/visual/VisualEditorModel";
import { StudioEditor } from "./StudioEditor";
import { button, el, labelled, tr } from "./StudioDom";
import { VisualEditorView } from "./visual/VisualEditorView";
import { StudioUi } from "./StudioUi";
import { pageFileKind } from "../../studio/media/StudioPageImporter";

/**
 * Editor de livros, in two ways the author switches between:
 * - **Texto**: the chapters in a row of tabs (moved with the arrows), the chapter's title and text,
 *   and a word count; the export makes the EPUB (reflowable) and the text PDF from it;
 * - **Páginas ilustradas**: pages laid out one by one in the visual editor, as in the comic editor
 *   (illustrations, a title page, a dedication or a whole picture book); exported after the cover
 *   and before the chapters.
 */
export class BookEditor extends StudioEditor<BookProject> {
  private currentId: string;
  private mode: "text" | "pages" = "text";
  private view: VisualEditorView | null = null;
  /** The illustrated pages' editor once it is on screen (importing waits for it). */
  private viewReady: Promise<VisualEditorView | null> = Promise.resolve(null);

  public constructor(project: BookProject, studio: LumeoStudio, onBack: () => void) {
    super(project, studio, onBack);
    this.currentId = project.chapterAt(0).id;
  }

  protected className(): string { return "studio-book-editor"; }

  /**
   * "Importar" (the Lumeo Web): from the device or a Google Drive link. An EPUB comes in as text
   * chapters; PDF, CBZ, CBR and pictures as illustrated pages, editable like a comic's pages.
   */
  protected override barActions(): HTMLElement[] {
    if (!StudioUi.simple) return [];
    const item = button("button button--secondary studio-editor__import", tr("studio.edit.import"), () => void (async () => {
      const { ImportSourceDialog } = await import("./ImportSourceDialog");
      const files = await new ImportSourceDialog("book").open();
      if (!files.length) return;
      const epubs = files.filter(file => pageFileKind(file) === "epub"), pages = files.filter(file => pageFileKind(file) !== "epub");
      if (epubs.length) await this.importChapters(epubs);
      if (pages.length) {
        if (this.mode !== "pages") { this.mode = "pages"; this.paintBody(); }
        const view = await this.viewReady;
        await view?.importFiles(pages);
      }
    })());
    item.title = tr("studio.edit.importHint");
    return [item];
  }

  /** The EPUBs' chapters added after the book's own (a still-empty first chapter is used, not left blank). */
  private async importChapters(files: readonly File[]): Promise<void> {
    const { EpubReader } = await import("../../studio/media/EpubReader");
    let added = 0;
    for (const file of files) {
      try {
        for (const chapter of (await EpubReader.open(file)).chapters()) {
          const first = this.project.chapterAt(0);
          const target = this.project.chapters.length === 1 && !first.title.trim() && !first.body.trim() ? first : this.project.addChapter();
          added++;
          this.project.editChapter(target.id, { title: (chapter.title || tr("studio.bookImport.chapter", { number: this.project.chapters.indexOf(target) + 1 })).slice(0, 300), body: chapter.body });
          if (added === 1) this.currentId = target.id;
        }
      } catch { /* the next file is still read */ }
    }
    if (added) { this.changed(); this.mode = "text"; this.paintBody(); }
    // An EPUB that could not be read, or one with no text at all, says so.
    this.notify(added ? tr("studio.bookImport.done", { count: added }) : tr("studio.bookImport.failed"));
  }

  protected paintBody(): void {
    this.closeVisual();
    this.body.dataset.mode = this.mode;
    const modes = el("div", "studio-mode-switch"); modes.setAttribute("role", "group"); modes.setAttribute("aria-label", tr("studio.book.mode"));
    for (const [mode, label] of [["text", "studio.book.modeText"], ["pages", "studio.book.modePages"]] as const) {
      const item = button("studio-mode-switch__option", tr(label), () => { if (this.mode !== mode) { this.mode = mode; this.paintBody(); } });
      item.setAttribute("aria-pressed", String(this.mode === mode));
      modes.append(item);
    }
    const content = el("div", "studio-book-editor__content");
    this.body.replaceChildren(modes, content);
    if (this.mode === "pages") this.paintPages(content); else this.paintText(content);
  }

  private paintPages(content: HTMLElement): void {
    content.replaceChildren(el("p", "studio-panel__note", tr("studio.book.pagesHelp")), el("p", "studio-panel__note", tr("studio.visual.loading")));
    this.viewReady = this.visualDocument().then(document => {
      if (this.mode !== "pages" || !content.isConnected) return null;
      const model = new VisualEditorModel(document, "pages");
      this.view = new VisualEditorView(model, this.studio, () => this.visualChanged(model.document));
      content.replaceChildren(el("p", "studio-panel__note", tr("studio.book.pagesHelp")), this.view.render());
      return this.view;
    });
  }

  private paintText(content: HTMLElement): void {
    const chapters = this.project.chapters;
    const chapter = this.project.chapter(this.currentId) ?? this.project.chapterAt(0);
    this.currentId = chapter.id;

    const tabs = el("nav", "studio-tabs studio-chapter-carousel"); tabs.setAttribute("aria-label", tr("studio.book.chapters"));
    chapters.forEach((item, index) => {
      const tab = button("studio-tabs__tab", item.title.trim() || tr("studio.book.chapter", { number: index + 1 }), () => { this.currentId = item.id; this.paintBody(); });
      if (item.id === chapter.id) tab.setAttribute("aria-current", "true");
      tabs.append(tab);
    });
    tabs.append(button("studio-tabs__tab studio-tabs__add", tr("studio.book.addChapter"), () => {
      this.currentId = this.project.addChapter().id; this.changed(); this.paintBody();
    }));

    const index = chapters.indexOf(chapter);
    const title = el("input", "input"); title.value = chapter.title; title.maxLength = 300;
    title.placeholder = tr("studio.book.chapter", { number: index + 1 });
    const text = el("textarea", "input studio-book-editor__text"); text.value = chapter.body; text.placeholder = tr("studio.book.placeholder");
    text.setAttribute("aria-label", tr("studio.book.text"));
    const words = el("p", "studio-book-editor__words", tr("studio.book.words", { count: chapter.wordCount }));
    title.addEventListener("input", () => { this.project.editChapter(chapter.id, { title: title.value }); this.changed(); });
    text.addEventListener("input", () => { this.project.editChapter(chapter.id, { body: text.value }); words.textContent = tr("studio.book.words", { count: chapter.wordCount }); this.changed(); });
    const move = (offset: -1 | 1, label: "studio.book.moveEarlier" | "studio.book.moveLater", icon: string, disabled: boolean): HTMLButtonElement => {
      const item = button("studio-round-button", icon, () => { this.project.moveChapter(chapter.id, offset); this.changed(); this.paintBody(); });
      item.setAttribute("aria-label", tr(label)); item.disabled = disabled; return item;
    };
    const remove = button("button button--danger studio-book-editor__remove", tr("studio.book.removeChapter"), () => {
      const name = chapter.title.trim() || tr("studio.book.chapter", { number: index + 1 });
      if ((chapter.title.trim() || chapter.body.trim()) && !window.confirm(tr("studio.book.removeChapterConfirm", { title: name }))) return;
      this.project.removeChapter(chapter.id); this.currentId = this.project.chapterAt(index - 1).id; this.changed(); this.paintBody();
    });

    const tools = el("div", "studio-book-editor__tools");
    tools.append(move(-1, "studio.book.moveEarlier", "‹", index === 0), move(1, "studio.book.moveLater", "›", index === chapters.length - 1), remove);
    content.replaceChildren(tabs, labelled(tr("studio.book.chapterTitle"), title), tools, text, words);
  }

  protected override closeVisual(): void { this.view?.destroy(); this.view = null; }
}
