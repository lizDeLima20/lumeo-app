import type { BookProject } from "../domain/BookProject";
import { wrapText } from "./PageGeometry";

/** A book page as text lines: the PDF renderer draws them, the tests read them. */
export interface BookPage {
  readonly lines: readonly { readonly text: string; readonly heading: boolean }[];
  readonly number: number;
}

/** The printed page of the exported PDF, in pixels (A5 proportions, sharp on a phone and in print). */
export const BOOK_PAGE = { width: 1240, height: 1754, margin: 130, body: 34, heading: 56, lineHeight: 1.55, footer: 70 } as const;

/**
 * Lays a book out in pages: every chapter starts on a new page with its title, paragraphs wrap
 * to the page width. The measuring function is the canvas's in the app and a stub in the tests.
 */
export class BookPaginator {
  public constructor(private readonly measureBody: (text: string) => number, private readonly measureHeading: (text: string) => number) {}

  public paginate(book: BookProject, untitled: (index: number) => string): BookPage[] {
    const width = BOOK_PAGE.width - BOOK_PAGE.margin * 2;
    const bodyLine = BOOK_PAGE.body * BOOK_PAGE.lineHeight, headingLine = BOOK_PAGE.heading * 1.25;
    const usable = BOOK_PAGE.height - BOOK_PAGE.margin * 2 - BOOK_PAGE.footer;
    const pages: BookPage[] = [];
    book.chapters.forEach((chapter, index) => {
      if (!chapter.title.trim() && !chapter.body.trim()) return;
      let lines: { text: string; heading: boolean }[] = [], used = 0;
      const flush = (): void => { if (lines.length) pages.push({ lines, number: pages.length + 1 }); lines = []; used = 0; };
      for (const line of wrapText(chapter.title.trim() || untitled(index), width, this.measureHeading)) { lines.push({ text: line, heading: true }); used += headingLine; }
      lines.push({ text: "", heading: false }); used += bodyLine;
      for (const line of wrapText(chapter.body.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n"), width, this.measureBody)) {
        if (used + bodyLine > usable) flush();
        if (used === 0 && line === "") continue;
        lines.push({ text: line, heading: false }); used += bodyLine;
      }
      flush();
    });
    return pages;
  }
}
