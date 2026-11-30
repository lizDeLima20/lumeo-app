import type { BookProject } from "../../studio/domain/BookProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import type { AiAssistAction } from "./AiAssistPanel";
import { StudioEditor } from "./StudioEditor";
import { button, el, labelled, tr } from "./StudioDom";

/**
 * Editor de livros: the chapters in a row of tabs, the chapter's title and text, a word count,
 * and the AI to continue the text or suggest where the chapter could go. Plain text for now; a
 * rich-text engine (TipTap) can take the textarea's place later (docs/STUDIO.md).
 */
export class BookEditor extends StudioEditor<BookProject> {
  private currentId: string;

  public constructor(project: BookProject, studio: LumeoStudio, onBack: () => void) {
    super(project, studio, onBack);
    this.currentId = project.chapterAt(0).id;
  }

  protected className(): string { return "studio-book-editor"; }

  protected paintBody(): void {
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
    const remove = button("button button--danger studio-book-editor__remove", tr("studio.book.removeChapter"), () => {
      const name = chapter.title.trim() || tr("studio.book.chapter", { number: index + 1 });
      if ((chapter.title.trim() || chapter.body.trim()) && !window.confirm(tr("studio.book.removeChapterConfirm", { title: name }))) return;
      this.project.removeChapter(chapter.id); this.currentId = this.project.chapterAt(index - 1).id; this.changed(); this.paintBody();
    });

    const head = el("div", "studio-book-editor__chapter-head");
    head.append(labelled(tr("studio.book.chapterTitle"), title), remove);
    this.body.replaceChildren(tabs, head, text, words);
  }

  protected assistActions(): readonly AiAssistAction[] {
    return [
      { label: "studio.ai.continue", run: async (idea, signal) => {
        const chapterId = this.currentId, text = await this.studio.assistant.continueChapter(this.project, chapterId, idea, signal);
        return { preview: text, accept: { label: "studio.ai.insert", run: () => { this.project.appendToChapter(chapterId, text); this.changed(); this.currentId = chapterId; this.paintBody(); } } };
      } },
      { label: "studio.ai.ideas", run: async (idea, signal) => ({ preview: await this.studio.assistant.chapterIdeas(this.project, this.currentId, idea, signal) }) },
    ];
  }
}
