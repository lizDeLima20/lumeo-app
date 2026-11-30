import { BookProject } from "../../studio/domain/BookProject";
import { ComicProject } from "../../studio/domain/ComicProject";
import type { StudioProjectKind } from "../../studio/domain/StudioProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { BaseView } from "../BaseView";
import { AiConnectionDialog } from "./AiConnectionDialog";
import { BookEditor } from "./BookEditor";
import { ComicEditor } from "./ComicEditor";
import { button, el, shortDate, tr } from "./StudioDom";

export interface StudioNavigation {
  home(): void;
  /** The hub (no id) or a project's editor. */
  open(projectId?: string): void;
}

/**
 * The "studio" route. Without a project: the hub, with the two editors to start from, the AI
 * connection and the person's projects. With ?project=<id>: that project's editor.
 */
export class StudioView extends BaseView {
  private editor: BookEditor | ComicEditor | null = null;
  private disposed = false;

  public constructor(private readonly studio: LumeoStudio, private readonly projectId: string | null, private readonly navigation: StudioNavigation) { super(); }

  public render(): HTMLElement {
    // BaseView.mount() unmounts before it renders: this render is the live one again.
    this.disposed = false;
    const root = this.createElement("section", "studio-view");
    if (this.projectId) void this.openEditor(root, this.projectId); else this.paintHub(root);
    return root;
  }

  public override unmount(): void {
    this.disposed = true;
    // The hub that opens next waits for this (LumeoStudio.idle): a blank project is gone before it lists.
    if (this.editor) this.studio.track(this.editor.close());
    this.editor = null;
    super.unmount();
  }

  private async openEditor(root: HTMLElement, id: string): Promise<void> {
    await this.studio.idle();
    const project = await this.studio.projects.get(id);
    if (this.disposed) return;
    if (project instanceof BookProject) this.editor = new BookEditor(project, this.studio, () => this.navigation.open());
    else if (project instanceof ComicProject) this.editor = new ComicEditor(project, this.studio, () => this.navigation.open());
    if (!this.editor) {
      root.replaceChildren(button("link-button studio-view__back", tr("studio.project.back"), () => this.navigation.open()), el("p", "studio-view__empty", tr("studio.project.notFound")));
      return;
    }
    root.replaceChildren(this.editor.render());
  }

  private paintHub(root: HTMLElement): void {
    const back = button("link-button studio-view__back", tr("studio.hub.back"), () => this.navigation.home());
    const head = el("header", "studio-view__head");
    head.append(el("span", "eyebrow", tr("studio.hub.beta")), el("h1", "studio-view__title", tr("studio.hub.title")), el("p", "page-subtitle studio-view__subtitle", tr("studio.hub.subtitle")));

    const create = el("div", "studio-view__create");
    const card = (kind: StudioProjectKind, icon: string, title: string, help: string): HTMLButtonElement => {
      const item = button(`studio-card studio-card--${kind}`, "", () => void this.studio.create(kind).then(id => this.navigation.open(id)));
      item.append(el("span", "studio-card__icon", icon), el("strong", "studio-card__title", title), el("span", "studio-card__help", help));
      return item;
    };
    create.append(card("comic", "💬", tr("studio.hub.comicTitle"), tr("studio.hub.comicHelp")), card("book", "✒", tr("studio.hub.bookTitle"), tr("studio.hub.bookHelp")));

    const ai = el("div", "studio-view__ai");
    const projects = el("section", "studio-projects");
    root.replaceChildren(back, head, create, ai, projects);
    void this.paintAi(ai);
    void this.paintProjects(projects);
  }

  private async paintAi(box: HTMLElement): Promise<void> {
    const connection = await this.studio.connections.current();
    const label = connection ? tr("studio.ai.connected", { provider: this.studio.connections.describe(connection.provider).label }) : tr("studio.ai.connect");
    const open = button("studio-assist__connection", label, () => void new AiConnectionDialog(this.studio.connections, this.studio.accountLogin).open().then(changed => { if (changed) void this.paintAi(box); }));
    open.classList.toggle("is-connected", Boolean(connection));
    box.replaceChildren(open, ...(connection ? [] : [el("p", "studio-assist__note", tr("studio.ai.notConnected"))]));
  }

  private async paintProjects(box: HTMLElement): Promise<void> {
    await this.studio.idle();
    const list = await this.studio.projects.list();
    const title = el("h2", "studio-projects__title", tr("studio.hub.projects"));
    if (list.length === 0) { box.replaceChildren(title, el("p", "studio-assist__note", tr("studio.hub.empty"))); return; }
    const items = el("ul", "studio-projects__list");
    list.forEach(entry => {
      const row = el("li", "studio-project");
      const open = button("studio-project__open", "", () => this.navigation.open(entry.id));
      open.append(el("span", "studio-project__kind", tr(entry.kind === "comic" ? "studio.hub.kindComic" : "studio.hub.kindBook")),
        el("strong", "studio-project__title", entry.title), el("span", "studio-project__date", tr("studio.hub.updated", { date: shortDate(entry.updatedAt) })));
      open.setAttribute("aria-label", `${tr("studio.hub.open")}: ${entry.title}`);
      const remove = button("studio-round-button studio-project__delete", "×", () => void (async () => {
        if (!window.confirm(tr("studio.hub.deleteConfirm", { title: entry.title }))) return;
        await this.studio.projects.delete(entry.id); await this.paintProjects(box);
      })());
      remove.setAttribute("aria-label", `${tr("studio.hub.delete")}: ${entry.title}`);
      row.append(open, remove); items.append(row);
    });
    box.replaceChildren(title, items);
  }
}
