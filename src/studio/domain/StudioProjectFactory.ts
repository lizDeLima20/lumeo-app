import { BookProject } from "./BookProject";
import { ComicProject } from "./ComicProject";
import type { StudioProject, StudioProjectKind, StudioProjectRecord } from "./StudioProject";

/** The one place that knows which class each kind of project is. */
export class StudioProjectFactory {
  public create(kind: StudioProjectKind, title: string): StudioProject {
    return kind === "comic" ? ComicProject.create(title) : BookProject.create(title);
  }

  /** A stored record back as its project; null for anything that is not one (a damaged entry). */
  public fromRecord(value: unknown): StudioProject | null {
    if (!value || typeof value !== "object") return null;
    const record = value as StudioProjectRecord;
    if (record.schema !== 1 || typeof record.id !== "string" || !record.id) return null;
    const safe: StudioProjectRecord = { ...record, title: typeof record.title === "string" ? record.title : "",
      createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date(0).toISOString(),
      updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date(0).toISOString() };
    if (record.kind === "comic") return ComicProject.fromRecord(safe);
    if (record.kind === "book") return BookProject.fromRecord(safe);
    return null;
  }
}
