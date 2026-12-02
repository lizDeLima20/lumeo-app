import { BookProject } from "../../studio/domain/BookProject";
import { ComicProject } from "../../studio/domain/ComicProject";
import type { StudioProjectKind } from "../../studio/domain/StudioProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { StudioCloud, type StudioCloudError } from "../../studio/sync/StudioCloud";
import type { TranslationKey } from "../../i18n/I18nManager";
import { BaseView } from "../BaseView";
import { button, el, shortDate, tr } from "./StudioDom";
import type { StudioPreviewContext } from "./StudioComicPreview";

export interface StudioNavigation {
  home(): void;
  /** The hub (no id) or a project's editor. */
  open(projectId?: string): void;
}

/**
 * The "studio" route. Without a project: the hub, with the two editors to start from and the
 * person's projects. With ?project=<id>: that project's editor.
 */
export class StudioView extends BaseView {
  /** The open project's editor (BookEditor or ComicEditor, loaded on demand from StudioEditors). */
  private editor: { render(): HTMLElement; close(): Promise<void>; setPreviewContext(context: StudioPreviewContext | null): void } | null = null;
  private disposed = false;

  /** `cloud`: "Projetos privados" in the author's Drive, where the Drive is available (null: no sync box). */
  public constructor(private readonly studio: LumeoStudio, private readonly projectId: string | null, private readonly navigation: StudioNavigation,
    private readonly cloud: StudioCloud | null = null,
    /** "Visualizar no leitor": the reader's preferences and the theme (null: no preview). */
    private readonly preview: StudioPreviewContext | null = null) { super(); }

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
    root.replaceChildren(el("p", "studio-panel__note", tr("studio.visual.loading")));
    await this.studio.idle();
    const [project, editors] = await Promise.all([this.studio.projects.get(id), import("./StudioEditors")]);
    if (this.disposed) return;
    if (project instanceof BookProject) this.editor = new editors.BookEditor(project, this.studio, () => this.navigation.open());
    else if (project instanceof ComicProject) this.editor = new editors.ComicEditor(project, this.studio, () => this.navigation.open());
    if (!this.editor) {
      root.replaceChildren(button("link-button studio-view__back", tr("studio.project.back"), () => this.navigation.open()), el("p", "studio-view__empty", tr("studio.project.notFound")));
      return;
    }
    this.editor.setPreviewContext(this.preview);
    root.classList.add("studio-view--editor");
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

    const projects = el("section", "studio-projects");
    root.replaceChildren(back, head, create, ...(this.cloud ? [this.paintCloud(this.cloud, projects)] : []), projects);
    void this.paintProjects(projects);
  }

  /** "Projetos no Google Drive": synced by itself when an account is connected; the button connects one. */
  private paintCloud(cloud: StudioCloud, projects: HTMLElement): HTMLElement {
    const box = el("section", "studio-cloud");
    const account = el("p", "studio-cloud__account"), status = el("p", "studio-cloud__status");
    status.setAttribute("role", "status");
    const errors: Readonly<Record<StudioCloudError, TranslationKey>> = { DENIED: "studio.sync.denied", REAUTHORIZE: "studio.sync.reauthorize", FULL: "studio.sync.full", BUSY: "studio.sync.busy", FAILED: "studio.sync.error" };
    const run = async (connect: boolean): Promise<void> => {
      sync.disabled = true;
      if (connect) status.textContent = tr("studio.sync.running");
      try {
        await this.studio.idle();
        const report = await cloud.sync(connect);
        if (this.disposed || !report) return;
        account.textContent = tr("studio.sync.account", { account: report.account });
        const lines = [report.pulled || report.pushed ? tr("studio.sync.changes", { account: report.account, received: report.pulled, sent: report.pushed }) : tr("studio.sync.done", { account: report.account })];
        if (report.copies) lines.push(tr("studio.sync.copies", { count: report.copies }));
        if (report.failed) lines.push(tr("studio.sync.failed", { count: report.failed }));
        status.textContent = lines.join(" ");
        if (report.pulled || report.copies) await this.paintProjects(projects);
      } catch (error) {
        if (!this.disposed) status.textContent = tr(errors[StudioCloud.failure(error).code]);
      } finally { sync.disabled = false; }
    };
    const sync = button("button button--secondary studio-cloud__button", tr("studio.sync.button"), () => void run(true));
    box.append(el("h2", "studio-cloud__title", tr("studio.sync.title")), el("p", "studio-panel__note", tr("studio.sync.help")), account, sync, status);
    void cloud.account().then(email => {
      if (!email || this.disposed) return;
      account.textContent = tr("studio.sync.account", { account: email });
      void run(false);
    });
    return box;
  }

  private async paintProjects(box: HTMLElement): Promise<void> {
    await this.studio.idle();
    const list = await this.studio.projects.list();
    const title = el("h2", "studio-projects__title", tr("studio.hub.projects"));
    if (list.length === 0) { box.replaceChildren(title, el("p", "studio-panel__note", tr("studio.hub.empty"))); return; }
    const items = el("ul", "studio-projects__list");
    list.forEach(entry => {
      const row = el("li", "studio-project");
      const open = button("studio-project__open", "", () => this.navigation.open(entry.id));
      open.append(el("span", "studio-project__kind", tr(entry.kind === "comic" ? "studio.hub.kindComic" : "studio.hub.kindBook")),
        el("strong", "studio-project__title", entry.title), el("span", "studio-project__date", tr("studio.hub.updated", { date: shortDate(entry.updatedAt) })));
      open.setAttribute("aria-label", `${tr("studio.hub.open")}: ${entry.title}`);
      const remove = button("studio-round-button studio-project__delete", "×", () => void (async () => {
        if (!window.confirm(tr("studio.hub.deleteConfirm", { title: entry.title }))) return;
        await this.studio.delete(entry.id); await this.paintProjects(box);
      })());
      remove.setAttribute("aria-label", `${tr("studio.hub.delete")}: ${entry.title}`);
      row.append(open, remove); items.append(row);
    });
    box.replaceChildren(title, items);
  }
}
