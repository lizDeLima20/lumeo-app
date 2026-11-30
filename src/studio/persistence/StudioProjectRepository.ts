import type { StorageAdapter } from "../../services/StorageService";
import { StudioProjectFactory } from "../domain/StudioProjectFactory";
import type { StudioProject, StudioProjectKind } from "../domain/StudioProject";

/** What the hub lists, without reading every project in full. */
export interface StudioProjectSummary {
  readonly id: string;
  readonly kind: StudioProjectKind;
  readonly title: string;
  readonly updatedAt: string;
}

/**
 * Where the Studio's projects are kept, on this device only. LumeoStudio gives it the app's
 * StorageService under the account's own namespace plus "studio" (lumeo:<account>:studio:*), so it
 * never reads or writes anything of the library or the readers, each account sees only its own
 * projects, and deleting the account (cleanAccountBrowserData) erases them too.
 * One entry per project plus a small index for the hub.
 *
 * Any StorageAdapter works: an IndexedDB adapter can replace the default one when books grow
 * beyond what localStorage holds comfortably (see docs/STUDIO.md).
 */
export class StudioProjectRepository {
  private static readonly INDEX = "index";

  public constructor(private readonly storage: StorageAdapter,
    private readonly factory: StudioProjectFactory = new StudioProjectFactory()) {}

  /** Most recently edited first. */
  public async list(): Promise<StudioProjectSummary[]> {
    const index = await this.storage.load<StudioProjectSummary[]>(StudioProjectRepository.INDEX);
    return (Array.isArray(index) ? index : []).filter(entry => entry && typeof entry.id === "string")
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async get(id: string): Promise<StudioProject | null> {
    return this.factory.fromRecord(await this.storage.load<unknown>(this.key(id)));
  }

  public async create(kind: StudioProjectKind, title: string): Promise<StudioProject> {
    const project = this.factory.create(kind, title);
    await this.save(project);
    return project;
  }

  public async save(project: StudioProject): Promise<void> {
    await this.storage.save(this.key(project.id), project.toRecord());
    const summary: StudioProjectSummary = { id: project.id, kind: project.kind, title: project.title, updatedAt: project.updatedAt };
    const others = (await this.list()).filter(entry => entry.id !== project.id);
    await this.storage.save(StudioProjectRepository.INDEX, [summary, ...others]);
  }

  public async delete(id: string): Promise<void> {
    await this.storage.remove(this.key(id));
    await this.storage.save(StudioProjectRepository.INDEX, (await this.list()).filter(entry => entry.id !== id));
  }

  private key(id: string): string { return `project:${id}`; }
}
