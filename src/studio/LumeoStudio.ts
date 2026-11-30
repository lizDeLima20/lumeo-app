import { I18nManager } from "../i18n/I18nManager";
import { StorageService } from "../services/StorageService";
import { AiConnectionStore } from "./ai/AiConnectionStore";
import { KeyPageAccountLogin, type AiAccountLogin } from "./ai/AiAccountLogin";
import { AiConnectionService } from "./ai/AiConnectionService";
import { StudioAssistant } from "./ai/StudioAssistant";
import type { StudioProjectKind } from "./domain/StudioProject";
import { StudioProjectRepository } from "./persistence/StudioProjectRepository";

/**
 * The Lumeo Studio as one object: its projects, the AI connection and the writing assistant.
 * App creates one per signed-in account (`owner`, the same namespace as the account's library)
 * and hands it to the "studio" route; nothing here reads or changes the library, the readers or
 * any other part of Lumeo (docs/STUDIO.md).
 */
export class LumeoStudio {
  public readonly projects: StudioProjectRepository;
  public readonly connections: AiConnectionService;
  public readonly assistant: StudioAssistant;
  public readonly accountLogin: AiAccountLogin;

  /** Everything kept under lumeo:<owner>:studio* : the account's own, erased with the account. */
  public constructor(owner: string, deps: { projects?: StudioProjectRepository; connections?: AiConnectionService; accountLogin?: AiAccountLogin } = {}) {
    this.projects = deps.projects ?? new StudioProjectRepository(new StorageService(`${owner}:studio`));
    this.connections = deps.connections ?? new AiConnectionService(new AiConnectionStore(new StorageService(`${owner}:studio-ai`)));
    this.accountLogin = deps.accountLogin ?? new KeyPageAccountLogin();
    this.assistant = new StudioAssistant(this.connections, () => I18nManager.shared.getLocale());
  }

  private pending: Promise<void> = Promise.resolve();

  /** Work that must end before the projects are listed again (an editor saving as it closes). */
  public track(work: Promise<void>): void { this.pending = this.pending.then(() => work).catch(() => undefined); }

  public idle(): Promise<void> { return this.pending; }

  /** A new project with the "untitled" name of the person's language; its id opens the editor. */
  public async create(kind: StudioProjectKind): Promise<string> {
    const i18n = I18nManager.shared;
    const project = await this.projects.create(kind, i18n.t(kind === "comic" ? "studio.project.untitledComic" : "studio.project.untitledBook"));
    return project.id;
  }
}
