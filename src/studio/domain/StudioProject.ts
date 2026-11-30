/** What can be created in the Lumeo Studio. New kinds (a script, a poem book...) add a value here
 *  and a subclass of StudioProject; the hub, the repository and the exporters follow. */
export type StudioProjectKind = "book" | "comic";

/** The plain shape every project is saved as: data only, versioned for future migrations. */
export interface StudioProjectRecord {
  readonly schema: 1;
  readonly id: string;
  readonly kind: StudioProjectKind;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The name printed on the cover and in the exported files (the author's pen name). */
  readonly authorName?: string;
  readonly cover?: StudioCoverData;
  /** The kind's own content (chapters, pages...), read back by its subclass. */
  readonly content: unknown;
}

/** Cover colour themes: the cover is drawn by CoverRenderer from these, the title and the author. */
export type StudioCoverTheme = "night" | "sunset" | "forest" | "paper";
export const STUDIO_COVER_THEMES: readonly StudioCoverTheme[] = ["night", "sunset", "forest", "paper"];

export interface StudioCoverData {
  /** An image imported from the device (StudioImageStore), drawn full-bleed behind the title. */
  readonly imageId: string | null;
  readonly theme: StudioCoverTheme;
  /** False when the image already carries the title (a finished cover drawn elsewhere). */
  readonly showTitle: boolean;
}

/** A new id for a project or any of its parts. */
export function studioId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * One work being created in the Studio: a book or a comic. It knows its own content, its cover
 * and how to write itself as a record; it never touches storage or the screen (the repository,
 * the image store, the renderers and the editors in src/views/studio do).
 */
export abstract class StudioProject {
  public abstract readonly kind: StudioProjectKind;
  private coverData: StudioCoverData;
  private pen: string;

  protected constructor(public readonly id: string, private currentTitle: string,
    public readonly createdAt: string, private lastUpdate: string, authorName = "", cover?: StudioCoverData) {
    this.pen = authorName;
    this.coverData = cover ?? { imageId: null, theme: "night", showTitle: true };
  }

  public get title(): string { return this.currentTitle; }
  public get updatedAt(): string { return this.lastUpdate; }
  public get authorName(): string { return this.pen; }
  public get cover(): StudioCoverData { return this.coverData; }

  public rename(title: string): void { this.currentTitle = title.trim().slice(0, 160); this.touch(); }

  public setAuthorName(name: string): void { this.pen = name.trim().slice(0, 80); this.touch(); }

  public setCover(change: Partial<StudioCoverData>): void { this.coverData = { ...this.coverData, ...change }; this.touch(); }

  /** Marks a change: every editing method of a subclass calls it. */
  protected touch(): void { this.lastUpdate = new Date().toISOString(); }

  /** Nothing written and no image yet: a project opened by mistake and left as it was is not kept. */
  public abstract isBlank(): boolean;

  /** Every image the project uses (cover included): what the image store must keep, and erase with it. */
  public imageIds(): string[] {
    return [...new Set([this.coverData.imageId, ...this.contentImageIds()].filter((id): id is string => Boolean(id)))];
  }

  protected contentImageIds(): string[] { return []; }

  protected abstract content(): unknown;

  public toRecord(): StudioProjectRecord {
    return { schema: 1, id: this.id, kind: this.kind, title: this.currentTitle, createdAt: this.createdAt, updatedAt: this.lastUpdate,
      authorName: this.pen, cover: this.coverData, content: this.content() };
  }
}

/** A stored cover, whatever was really there. */
export function coverFrom(value: unknown): StudioCoverData {
  const theme = field(value, "theme");
  return {
    imageId: text(field(value, "imageId"), 80) || null,
    theme: STUDIO_COVER_THEMES.includes(theme as StudioCoverTheme) ? theme as StudioCoverTheme : "night",
    showTitle: field(value, "showTitle") !== false,
  };
}

/** A string read from a stored record, whatever was really there. */
export function text(value: unknown, max = 200_000): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/** An array read from a stored record, whatever was really there. */
export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A field of an object read from a stored record. */
export function field(value: unknown, name: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined;
}
