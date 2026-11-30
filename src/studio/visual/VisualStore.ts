import type { StorageAdapter } from "../../services/StorageService";
import type { StudioProject } from "../domain/StudioProject";
import { migrateProject, readVisualDocument, type VisualDocument } from "./VisualDocument";

/**
 * Where a project's visual document is kept: next to the project, in the account's own Studio
 * storage (lumeo:<account>:studio:visual:<id>), erased with it. The first time a project is opened
 * in the visual editor it is built from what the project already had (migrateProject).
 * It is also kept in "Projetos privados" in the author's Drive (StudioDriveSync, docs/STUDIO_COMMUNITY_SPEC.md §4).
 */
export class VisualStore {
  public constructor(private readonly storage: StorageAdapter) {}

  private key(id: string): string { return `visual:${id}`; }

  public async load(project: StudioProject, labels: { untitled: string }): Promise<VisualDocument> {
    const stored = readVisualDocument(await this.storage.load<unknown>(this.key(project.id)));
    return stored ?? migrateProject(project, labels);
  }

  /** Null when the project was never opened in the visual editor. */
  public async find(projectId: string): Promise<VisualDocument | null> {
    return readVisualDocument(await this.storage.load<unknown>(this.key(projectId)));
  }

  public save(document: VisualDocument): Promise<void> { return this.storage.save(this.key(document.projectId), document); }

  public remove(projectId: string): Promise<void> { return this.storage.remove(this.key(projectId)); }
}
