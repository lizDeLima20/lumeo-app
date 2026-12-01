import type { BookProject } from "../../studio/domain/BookProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { VisualEditorModel } from "../../studio/visual/VisualEditorModel";
import { StudioEditor } from "./StudioEditor";
import { button, el, labelled, tr } from "./StudioDom";
import { VisualEditorView } from "./visual/VisualEditorView";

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

  public constructor(project: BookProject, studio: LumeoStudio, onBack: () => void) {
    super(project, studio, onBack);
    this.currentId = project.chapterAt(0).id;
  }

  protected className(): string { return "studio-book-editor"; }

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
    void this.visualDocument().then(document => {
      if (this.mode !== "pages" || !content.isConnected) return;
      const model = new VisualEditorModel(document, "pages");
      this.view = new VisualEditorView(model, this.studio, () => this.visualChanged(model.document));
      content.replaceChildren(el("p", "studio-panel__note", tr("studio.book.pagesHelp")), this.view.render());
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
