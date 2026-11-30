import { StudioProject, field, list, studioId, text, type StudioProjectRecord } from "./StudioProject";

/** One chapter of a book being written. */
export class BookChapter {
  public constructor(public readonly id: string, public title: string, public body: string) {}

  public get wordCount(): number { return countWords(this.body); }

  public toJSON(): { id: string; title: string; body: string } { return { id: this.id, title: this.title, body: this.body }; }

  public static fromJSON(value: unknown): BookChapter {
    return new BookChapter(text(field(value, "id")) || studioId(), text(field(value, "title"), 300), text(field(value, "body")));
  }
}

/** A book written in the Studio: an ordered list of chapters. A book always has one chapter. */
export class BookProject extends StudioProject {
  public readonly kind = "book" as const;
  private readonly chapterList: BookChapter[];

  private constructor(id: string, title: string, createdAt: string, updatedAt: string, chapters: BookChapter[]) {
    super(id, title, createdAt, updatedAt);
    this.chapterList = chapters.length > 0 ? chapters : [new BookChapter(studioId(), "", "")];
  }

  public static create(title: string): BookProject {
    const now = new Date().toISOString();
    return new BookProject(studioId(), title, now, now, []);
  }

  public static fromRecord(record: StudioProjectRecord): BookProject {
    return new BookProject(record.id, record.title, record.createdAt, record.updatedAt, list(field(record.content, "chapters")).map(BookChapter.fromJSON));
  }

  public get chapters(): readonly BookChapter[] { return this.chapterList; }

  public chapter(id: string): BookChapter | undefined { return this.chapterList.find(chapter => chapter.id === id); }

  /** The chapter at a position, else the nearest one: a book is never without a chapter. */
  public chapterAt(index: number): BookChapter {
    return this.chapterList[Math.min(Math.max(0, index), this.chapterList.length - 1)] as BookChapter;
  }

  public get wordCount(): number { return this.chapterList.reduce((sum, chapter) => sum + chapter.wordCount, 0); }

  public addChapter(): BookChapter {
    const chapter = new BookChapter(studioId(), "", "");
    this.chapterList.push(chapter); this.touch(); return chapter;
  }

  /** The last chapter is never removed: it is emptied instead. */
  public removeChapter(id: string): void {
    const index = this.chapterList.findIndex(chapter => chapter.id === id);
    if (index < 0) return;
    if (this.chapterList.length === 1) { const only = this.chapterAt(0); only.title = ""; only.body = ""; }
    else this.chapterList.splice(index, 1);
    this.touch();
  }

  public editChapter(id: string, change: { title?: string; body?: string }): void {
    const chapter = this.chapter(id);
    if (!chapter) return;
    if (change.title !== undefined) chapter.title = change.title.slice(0, 300);
    if (change.body !== undefined) chapter.body = change.body;
    this.touch();
  }

  /** Text the AI wrote, added at the end of a chapter as a new paragraph. */
  public appendToChapter(id: string, addition: string): void {
    const chapter = this.chapter(id), extra = addition.trim();
    if (!chapter || !extra) return;
    chapter.body = chapter.body.trim() ? `${chapter.body.replace(/\s+$/, "")}\n\n${extra}` : extra;
    this.touch();
  }

  public isBlank(): boolean { return this.chapterList.every(chapter => !chapter.title.trim() && !chapter.body.trim()); }

  public plainText(): string {
    return this.chapterList.map((chapter, index) => `# ${chapter.title || `${index + 1}`}\n\n${chapter.body}`).join("\n\n");
  }

  protected content(): unknown { return { chapters: this.chapterList.map(chapter => chapter.toJSON()) }; }
}

export function countWords(value: string): number {
  const words = value.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return words ? words.length : 0;
}
