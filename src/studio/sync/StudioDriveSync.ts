import { AuthorDriveWorkspace, DriveWorkspaceError, sha256Hex, type RemoteProject } from "../../drive/AuthorDriveWorkspace";
import type { StorageAdapter } from "../../services/StorageService";
import { studioId, type StudioProjectRecord } from "../domain/StudioProject";
import { StudioProjectFactory } from "../domain/StudioProjectFactory";
import type { StudioImageRepository } from "../media/StudioImageStore";
import type { StudioProjectRepository } from "../persistence/StudioProjectRepository";
import { readVisualDocument, visualImageIds, type VisualDocument } from "../visual/VisualDocument";
import type { VisualStore } from "../visual/VisualStore";

/** What is written to "projeto.json" in the project's folder: the project, its pages and where each image is. */
export interface ProjectBundle {
  readonly format: "lumeo-studio-project";
  readonly schema: 1;
  readonly savedAt: string;
  readonly project: StudioProjectRecord;
  readonly visual: VisualDocument | null;
  readonly images: readonly BundleImage[];
}
export interface BundleImage { readonly id: string; readonly fileId: string; readonly sha: string; readonly width: number; readonly height: number; readonly type: string }

/** What this device knows about a project it synced with one Drive account. */
interface SyncEntry {
  folderId: string | null;
  dataFileId: string;
  /** Drive's version of projeto.json when this device last wrote or read it. */
  version: string | null;
  /** The project as it was then (project + pages): a different hash now means it was edited here. */
  hash: string;
  images: Record<string, { fileId: string; sha: string }>;
  /** Removed from Drive elsewhere: kept on this device, sent again only if edited here. */
  detached?: boolean;
}

export interface StudioSyncReport { pushed: number; pulled: number; copies: number; trashed: number; detached: number; failed: number }

/** The parts of LumeoStudio the sync works with. */
export interface SyncableStudio {
  readonly projects: StudioProjectRepository;
  readonly visual: VisualStore;
  readonly images: StudioImageRepository;
  delete(id: string): Promise<void>;
}

const MAX_BUNDLE = 20 * 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;
/** Errors that stop the whole run (no access, no space): every other project would fail the same way. */
const FATAL = new Set(["DRIVE_REAUTHORIZE", "DRIVE_DENIED", "DRIVE_FULL", "DRIVE_RATE_LIMITED"]);

/**
 * "Projetos privados": the Studio's projects kept in the author's own Drive, so a project started
 * on the computer continues on the phone (docs/STUDIO_COMMUNITY_SPEC.md §4). Each project is a
 * folder with projeto.json (the project and its pages) and its images (one file per image,
 * sent once: they are found again by their SHA-256). Private files: never shared, drive.file only,
 * nothing about them goes to Supabase.
 *
 * Conflicts: each side is compared with what this device last synced (Drive's version of
 * projeto.json, a hash of the local project). Edited on one side only: that side wins. Edited on
 * both: nothing is lost - this device keeps its version (and sends it) and the other one comes in
 * as a copy ("… (outro aparelho)"). Deleted here: the folder goes to Drive's trash (30 days to
 * restore it). Deleted elsewhere: kept here, never deleted automatically.
 */
export class StudioDriveSync {
  private running: Promise<StudioSyncReport> | null = null;

  public constructor(private readonly studio: SyncableStudio, private readonly storage: StorageAdapter,
    private readonly labels: { copyTitle: (title: string) => string }, private readonly factory = new StudioProjectFactory()) {}

  private key(account: string): string { return `driveSync:${account.toLowerCase()}`; }

  /** One run at a time: a second call while one runs gets the same result. */
  public sync(workspace: AuthorDriveWorkspace, account: string): Promise<StudioSyncReport> {
    this.running ??= this.run(workspace, account).finally(() => { this.running = null; });
    return this.running;
  }

  /** Whether a project was ever sent to this Drive account from here (for the hub's badge). */
  public async synced(account: string): Promise<Set<string>> {
    const state = await this.storage.load<Record<string, SyncEntry>>(this.key(account)) ?? {};
    return new Set(Object.entries(state).filter(([, entry]) => !entry.detached).map(([id]) => id));
  }

  private async run(workspace: AuthorDriveWorkspace, account: string): Promise<StudioSyncReport> {
    const report: StudioSyncReport = { pushed: 0, pulled: 0, copies: 0, trashed: 0, detached: 0, failed: 0 };
    const state = await this.storage.load<Record<string, SyncEntry>>(this.key(account)) ?? {};
    const save = (): Promise<void> => this.storage.save(this.key(account), state);
    const remote = new Map<string, RemoteProject>();
    for (const item of await workspace.projects()) if (!remote.has(item.projectId)) remote.set(item.projectId, item);
    const local = await this.studio.projects.list();
    const step = async (work: () => Promise<void>): Promise<void> => {
      try { await work(); await save(); }
      catch (error) { if (error instanceof DriveWorkspaceError && FATAL.has(error.code)) { await save(); throw error; } report.failed++; }
    };

    for (const summary of local) await step(async () => {
      const id = summary.id, entry = state[id], there = remote.get(id);
      const current = await this.current(id);
      if (!current) return;
      if (!there) {
        if (entry && !entry.detached && entry.hash === current.hash) { state[id] = { ...entry, detached: true }; report.detached++; return; }
        if (entry?.detached && entry.hash === current.hash) return;
        if (!entry && current.blank) return;
        state[id] = await this.push(workspace, id, null); report.pushed++; return;
      }
      const editedHere = !entry || entry.detached || entry.hash !== current.hash, editedThere = !entry || entry.version !== there.version;
      if (!editedHere && !editedThere) return;
      if (editedHere && !editedThere) {
        // Someone may have written it since the listing: check right before replacing it.
        const now = await workspace.metadata(there.dataFileId);
        if (now.version === there.version) { state[id] = await this.push(workspace, id, there, entry); report.pushed++; return; }
      }
      if (!editedHere) { state[id] = await this.pull(workspace, there); report.pulled++; return; }
      // Edited on both sides (or never compared): the same content needs nothing; else the other comes in as a copy.
      const bundle = await this.bundle(workspace, there);
      if (await this.hashOf(bundle.project, readVisualDocument(bundle.visual)) === current.hash) {
        state[id] = { folderId: there.folderId, dataFileId: there.dataFileId, version: there.version, hash: current.hash, images: imagesOf(bundle) }; return;
      }
      await this.importCopy(workspace, bundle); report.copies++;
      state[id] = await this.push(workspace, id, there, entry); report.pushed++;
    });

    const known = new Set(local.map(item => item.id));
    for (const there of remote.values()) {
      if (known.has(there.projectId)) continue;
      await step(async () => {
        const entry = state[there.projectId];
        if (entry && !entry.detached && entry.version === there.version) {
          // Deleted on this device and not changed elsewhere since: to Drive's trash.
          await workspace.trash(there.dataFileId);
          if (there.folderId) await workspace.trash(there.folderId);
          delete state[there.projectId]; report.trashed++; return;
        }
        state[there.projectId] = await this.pull(workspace, there); report.pulled++;
      });
    }
    // Copies made in this run are new local projects: send them too.
    for (const summary of await this.studio.projects.list()) {
      if (state[summary.id] || remote.has(summary.id) || known.has(summary.id)) continue;
      await step(async () => { const current = await this.current(summary.id); if (current && !current.blank) { state[summary.id] = await this.push(workspace, summary.id, null); report.pushed++; } });
    }
    await save();
    return report;
  }

  /** The local project as the sync sees it. */
  private async current(id: string): Promise<{ record: StudioProjectRecord; visual: VisualDocument | null; hash: string; blank: boolean; images: string[] } | null> {
    const project = await this.studio.projects.get(id);
    if (!project) return null;
    const visual = await this.studio.visual.find(id), record = project.toRecord();
    return { record, visual, hash: await this.hashOf(record, visual), blank: project.isBlank() && !visual,
      images: [...new Set([...project.imageIds(), ...(visual ? visualImageIds(visual) : [])])] };
  }

  private async hashOf(record: StudioProjectRecord, visual: VisualDocument | null): Promise<string> {
    const project = this.factory.fromRecord(record);
    return sha256Hex(new TextEncoder().encode(JSON.stringify({ project: project?.toRecord() ?? record, visual })));
  }

  private async push(workspace: AuthorDriveWorkspace, id: string, there: RemoteProject | null, entry?: SyncEntry): Promise<SyncEntry> {
    const current = await this.current(id);
    if (!current) throw new Error("STUDIO_PROJECT_MISSING");
    const folder = entry?.folderId ?? there?.folderId ?? await workspace.projectFolder(id, current.record.title);
    const images: BundleImage[] = [], sent: SyncEntry["images"] = {};
    for (const imageId of current.images) {
      const image = await this.studio.images.get(imageId);
      if (!image) continue;
      let known = entry?.images[imageId];
      if (!known) {
        const bytes = new Uint8Array(await image.blob.arrayBuffer()), sha = await sha256Hex(bytes);
        const file = await workspace.putFile(folder, `imagem-${sha.slice(0, 12)}.${extension(image.blob.type)}`, image.blob.type || "application/octet-stream", bytes,
          { visibility: "private", labels: { lumeoRole: "projectImage", lumeoProjectId: id } });
        known = { fileId: file.id, sha };
      }
      sent[imageId] = known;
      images.push({ id: imageId, fileId: known.fileId, sha: known.sha, width: image.width, height: image.height, type: image.blob.type });
    }
    const bundle: ProjectBundle = { format: "lumeo-studio-project", schema: 1, savedAt: new Date().toISOString(), project: current.record, visual: current.visual, images };
    const bytes = new TextEncoder().encode(JSON.stringify(bundle));
    const labels = { lumeoRole: "projectData", lumeoProjectId: id, lumeoUpdatedAt: current.record.updatedAt, lumeoKind: current.record.kind };
    const replace = entry?.dataFileId ?? there?.dataFileId;
    const write = (replaceFileId?: string) => workspace.putFile(folder, "projeto.json", "application/json", bytes, { visibility: "private", labels, ...(replaceFileId ? { replaceFileId } : {}) });
    const file = await write(replace).catch((error: unknown) => {
      if (replace && error instanceof DriveWorkspaceError && error.code === "DRIVE_NOT_FOUND") return write();
      throw error;
    });
    return { folderId: folder, dataFileId: file.id, version: file.version, hash: current.hash, images: sent };
  }

  /** projeto.json as written by push, checked before anything of it is used. */
  private async bundle(workspace: AuthorDriveWorkspace, there: RemoteProject): Promise<ProjectBundle> {
    const bytes = await workspace.read(there.dataFileId);
    if (bytes.length > MAX_BUNDLE) throw new Error("STUDIO_BUNDLE_TOO_LARGE");
    const value = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ProjectBundle>;
    if (value?.format !== "lumeo-studio-project" || value.schema !== 1 || !value.project || value.project.id !== there.projectId || !this.factory.fromRecord(value.project)) throw new Error("STUDIO_BUNDLE_INVALID");
    const images = (Array.isArray(value.images) ? value.images : []).filter(image => image && SAFE_ID.test(String(image.id)) && SAFE_ID.test(String(image.fileId))
      && Number.isFinite(image.width) && Number.isFinite(image.height) && typeof image.type === "string" && /^image\/[a-z+.-]{1,40}$/.test(image.type));
    return { format: "lumeo-studio-project", schema: 1, savedAt: String(value.savedAt ?? ""), project: value.project, visual: readVisualDocument(value.visual), images };
  }

  /** Drive's version replaces the one here (edited only elsewhere, or new to this device). */
  private async pull(workspace: AuthorDriveWorkspace, there: RemoteProject): Promise<SyncEntry> {
    const bundle = await this.bundle(workspace, there);
    await this.restoreImages(workspace, bundle.images, new Map());
    const project = this.factory.fromRecord(bundle.project)!;
    const visual = bundle.visual ? { ...bundle.visual, projectId: project.id } : null;
    await this.studio.projects.save(project);
    if (visual) await this.studio.visual.save(visual); else await this.studio.visual.remove(project.id);
    const current = await this.current(project.id);
    return { folderId: there.folderId, dataFileId: there.dataFileId, version: there.version, hash: current!.hash, images: imagesOf(bundle) };
  }

  /** The other device's version as a new project here, with its own ids (deleting one never touches the other). */
  private async importCopy(workspace: AuthorDriveWorkspace, bundle: ProjectBundle): Promise<void> {
    const ids = new Map<string, string>([[bundle.project.id, studioId()]]);
    for (const image of bundle.images) ids.set(image.id, studioId());
    let json = JSON.stringify({ project: bundle.project, visual: bundle.visual });
    for (const [from, to] of ids) json = json.split(from).join(to);
    const copy = JSON.parse(json) as { project: StudioProjectRecord; visual: VisualDocument | null };
    await this.restoreImages(workspace, bundle.images, ids);
    const project = this.factory.fromRecord({ ...copy.project, title: this.labels.copyTitle(copy.project.title) })!;
    await this.studio.projects.save(project);
    const visual = readVisualDocument(copy.visual);
    if (visual) await this.studio.visual.save({ ...visual, projectId: project.id });
  }

  /** Images missing here, from Drive (or from this device, for a copy of a project it has). */
  private async restoreImages(workspace: AuthorDriveWorkspace, images: readonly BundleImage[], ids: Map<string, string>): Promise<void> {
    for (const image of images) {
      const id = ids.get(image.id) ?? image.id;
      if (await this.studio.images.get(id)) continue;
      const here = ids.size ? await this.studio.images.get(image.id) : null;
      const blob = here?.blob ?? new Blob([await workspace.read(image.fileId) as BlobPart], { type: image.type });
      await this.studio.images.restore({ id, blob, width: image.width, height: image.height });
    }
  }
}

function imagesOf(bundle: ProjectBundle): SyncEntry["images"] {
  return Object.fromEntries(bundle.images.map(image => [image.id, { fileId: image.fileId, sha: image.sha }]));
}

function extension(type: string): string {
  return type === "image/png" ? "png" : type === "image/webp" ? "webp" : type === "image/gif" ? "gif" : "jpg";
}
