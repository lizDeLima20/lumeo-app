/** What can be created in the Lumeo Studio. New kinds (a script, a poem book...) add a value here
 *  and a subclass of StudioProject; the hub, the repository and the AI assistant follow. */
export type StudioProjectKind = "book" | "comic";

/** The plain shape every project is saved as: data only, versioned for future migrations. */
export interface StudioProjectRecord {
  readonly schema: 1;
  readonly id: string;
  readonly kind: StudioProjectKind;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The kind's own content (chapters, pages...), read back by its subclass. */
  readonly content: unknown;
}

/** A new id for a project or any of its parts. */
export function studioId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * One work being created in the Studio: a book or a comic. It knows its own content and how to
 * write itself as a record; it never touches storage or the screen (StudioProjectRepository and
 * the editors in src/views/studio do).
 */
export abstract class StudioProject {
  public abstract readonly kind: StudioProjectKind;

  protected constructor(public readonly id: string, private currentTitle: string,
    public readonly createdAt: string, private lastUpdate: string) {}

  public get title(): string { return this.currentTitle; }
  public get updatedAt(): string { return this.lastUpdate; }

  public rename(title: string): void { this.currentTitle = title.trim().slice(0, 160); this.touch(); }

  /** Marks a change: every editing method of a subclass calls it. */
  protected touch(): void { this.lastUpdate = new Date().toISOString(); }

  /** Nothing written yet: a project opened by mistake and left as it was is not kept. */
  public abstract isBlank(): boolean;

  /** The whole work as plain text, the context the AI assistant reads. */
  public abstract plainText(): string;

  protected abstract content(): unknown;

  public toRecord(): StudioProjectRecord {
    return { schema: 1, id: this.id, kind: this.kind, title: this.currentTitle, createdAt: this.createdAt, updatedAt: this.lastUpdate, content: this.content() };
  }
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
