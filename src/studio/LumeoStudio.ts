import { I18nManager } from "../i18n/I18nManager";
import { StorageService } from "../services/StorageService";
import type { StudioProjectKind } from "./domain/StudioProject";
import { StudioExportService } from "./export/StudioExportService";
import { StudioImageImporter } from "./media/StudioImageImporter";
import { IndexedDbStudioImageStore, studioImageDatabaseName, type StudioImageRepository } from "./media/StudioImageStore";
import { StudioProjectRepository } from "./persistence/StudioProjectRepository";
import { StudioRenderer } from "./render/StudioRenderer";
import { SceneRenderer } from "./visual/SceneRenderer";
import { visualImageIds } from "./visual/VisualDocument";
import { VisualStore } from "./visual/VisualStore";
import { StudioDriveSync, type SyncableStudio } from "./sync/StudioDriveSync";

/**
 * The Lumeo Studio as one object: the account's projects, their images, and the way to export
 * them (PDF, EPUB, CBZ). App creates one per signed-in account (`owner`, the same namespace as the
 * account's library); nothing here reads or changes the library, the readers or any other part of
 * Lumeo (docs/STUDIO.md). There is no AI service here: the Studio calls no paid API.
 */
export class LumeoStudio implements SyncableStudio {
  public readonly projects: StudioProjectRepository;
  public readonly images: StudioImageRepository;
  public readonly importer: StudioImageImporter;
  /** The page-by-page (visual) documents, next to the projects. */
  public readonly visual: VisualStore;
  /** "Projetos privados": the projects in the author's own Drive, to continue on another device. */
  public readonly drive: StudioDriveSync;
  private pending: Promise<void> = Promise.resolve();

  /** Projects under lumeo:<owner>:studio*, images in the IndexedDB lumeo-studio-<owner>: erased with the account. */
  public constructor(owner: string, deps: { projects?: StudioProjectRepository; images?: StudioImageRepository; visual?: VisualStore } = {}) {
    const storage = new StorageService(`${owner}:studio`);
    this.projects = deps.projects ?? new StudioProjectRepository(storage);
    this.visual = deps.visual ?? new VisualStore(storage);
    this.images = deps.images ?? new IndexedDbStudioImageStore(studioImageDatabaseName(owner));
    this.importer = new StudioImageImporter(this.images);
    this.drive = new StudioDriveSync(this, storage, { copyTitle: title => I18nManager.shared.t("studio.sync.copyTitle", { title }) });
  }

  /** The exporter, with the names of the person's language (untitled, "Capítulo 3"...). */
  public exporter(): StudioExportService {
    const i18n = I18nManager.shared;
    return new StudioExportService(new StudioRenderer(this.images), {
      untitled: i18n.t("studio.project.untitled"), chapter: index => i18n.t("studio.book.chapter", { number: index + 1 }), language: i18n.getLocale(),
    }, { store: this.visual, scene: new SceneRenderer(this.images) });
  }

  /** Work that must end before the projects are listed again (an editor saving as it closes). */
  public track(work: Promise<void>): void { this.pending = this.pending.then(() => work).catch(() => undefined); }

  public idle(): Promise<void> { return this.pending; }

  /** A new project with the "untitled" name of the person's language; its id opens the editor. */
  public async create(kind: StudioProjectKind): Promise<string> {
    const i18n = I18nManager.shared;
    const project = await this.projects.create(kind, i18n.t(kind === "comic" ? "studio.project.untitledComic" : "studio.project.untitledBook"));
    return project.id;
  }

  /** A project and every image it used. */
  public async delete(id: string): Promise<void> {
    const project = await this.projects.get(id), visual = await this.visual.find(id).catch(() => null);
    await this.projects.delete(id);
    await this.visual.remove(id).catch(() => undefined);
    const images = [...(project?.imageIds() ?? []), ...(visual ? visualImageIds(visual) : [])];
    if (images.length) await this.images.delete([...new Set(images)]).catch(() => undefined);
  }
}
