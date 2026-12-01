import type { CommunityWork, WorkKind } from "../../community/CommunityTypes";
import { reviewNoteText } from "./CommunityDom";
import { LumeoCommunity } from "../../community/LumeoCommunity";
import type { StudioProjectSummary } from "../../studio/persistence/StudioProjectRepository";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { BaseView } from "../BaseView";
import { shortDate } from "../studio/StudioDom";
import { openAuthorProfileDialog } from "./AuthorProfileDialog";
import { DriveAccountsPanel } from "./DriveAccountsPanel";
import { avatar, button, communityErrorText, el, statusChip, statusLine, tr, type CommunityNavigation } from "./CommunityDom";
import { openPublishDialog } from "./PublishDialog";

/**
 * "Minhas obras": the author's profile, then "Meus livros" / "Minhas HQs" - the Studio projects of
 * that kind with their Community status, and works registered by link - with "Publicar" (or edit
 * the publication), "Editar no Estúdio", and the people the author blocked.
 */
export class MyWorksView extends BaseView {
  private kind: WorkKind = "book";

  public constructor(private readonly community: LumeoCommunity, private readonly studio: LumeoStudio, private readonly navigation: CommunityNavigation) { super(); }

  public render(): HTMLElement {
    const root = this.createElement("section", "community-view community-mine");
    const back = button("link-button community-back", tr("community.back"), () => this.navigation.feed());
    const head = el("header", "community-view__head");
    head.append(el("h1", "community-view__title", tr("community.myWorks")), el("p", "page-subtitle", tr("community.mine.subtitle")));
    const profile = el("section", "community-profile-card"), status = statusLine();
    const tabs = el("nav", "community-tabs"); tabs.setAttribute("aria-label", tr("community.myWorks"));
    const list = el("div", "community-mine__list"), blocks = el("section", "community-mine__blocks");
    const actions = el("div", "community-view__shortcuts");
    // Where the works are stored: the author's own Google Drive accounts (only where Drive can be authorized).
    const storage = this.community.drive ? new DriveAccountsPanel(this.community.drive.connections).render() : null;
    const demo = this.community.demo ? [el("p", "community-preview-note", tr("community.preview.note"))] : [];
    root.append(back, head, ...demo, profile, ...(storage ? [storage] : []), tabs, actions, status, list, blocks);

    let works: CommunityWork[] = [], projects: StudioProjectSummary[] = [], closed = false;
    const paintTabs = (): void => tabs.replaceChildren(...(["book", "comic"] as const).map(kind => {
      const tab = button("community-tabs__tab", tr(kind === "book" ? "community.mine.books" : "community.mine.comics"), () => { this.kind = kind; paintTabs(); void paintList(); });
      if (kind === this.kind) tab.setAttribute("aria-current", "page"); return tab;
    }));

    const paintProfile = async (): Promise<void> => {
      try {
        const me = await this.community.me();
        profile.replaceChildren();
        if (!me.author) {
          profile.append(el("p", "community-dialog__help", tr("community.profile.missing")),
            button("button button--primary", tr("community.profile.create"), () => void openAuthorProfileDialog(this.community, null).then(saved => { if (saved) void refresh(); })));
          return;
        }
        const author = me.author, info = el("div", "community-profile-card__info");
        info.append(el("strong", undefined, author.penName), el("span", "community-dialog__help", author.bio || tr("community.profile.noBio")));
        if (author.status === "suspended") info.append(el("span", "community-chip", tr("community.profile.suspended")));
        profile.append(avatar(author.penName, author.photoUrl, "community-avatar community-avatar--large"), info,
          button("button button--secondary", tr("community.profile.edit"), () => void openAuthorProfileDialog(this.community, author).then(saved => { if (saved) void refresh(); })),
          button("link-button", tr("community.profile.view"), () => this.navigation.author(author.uid)));
      } catch (error) {
        closed = LumeoCommunity.closed(error);
        profile.replaceChildren(el("p", "community-status", communityErrorText(error)));
      }
    };

    const paintList = async (): Promise<void> => {
      const kind = this.kind;
      actions.replaceChildren(
        button("button button--primary", tr(kind === "book" ? "community.mine.newBook" : "community.mine.newComic"), () => void this.studio.create(kind).then(id => this.navigation.studio(id))),
        button("button button--secondary", tr("community.mine.byLink"), () => void openPublishDialog(this.community, this.studio, { kind, project: null, work: null }).then(() => refresh())),
        button("link-button community-mine__studio", tr("community.mine.openStudio"), () => this.navigation.studio()));
      const rows: HTMLElement[] = [];
      const ownProjects = projects.filter(item => item.kind === kind), linked = new Set<string>();
      for (const summary of ownProjects) {
        const workId = await this.community.workOf(summary.id), work = works.find(item => item.id === workId) ?? null;
        if (work) linked.add(work.id);
        rows.push(this.row(summary.title, shortDate(summary.updatedAt), work, [
          button("button button--secondary", tr("community.mine.edit"), () => this.navigation.studio(summary.id)),
          button("button button--primary", tr(work ? "community.mine.publication" : "community.mine.publish"), () => void (async () => {
            const project = await this.studio.projects.get(summary.id);
            await openPublishDialog(this.community, this.studio, { kind, project, work }); await refresh();
          })()),
        ]));
      }
      works.filter(item => item.kind === kind && !linked.has(item.id)).forEach(work => rows.push(this.row(work.title, shortDate(work.updatedAt ?? ""), work, [
        button("button button--primary", tr("community.mine.publication"), () => void openPublishDialog(this.community, this.studio, { kind, project: null, work }).then(() => refresh())),
        ...(work.status === "published" ? [button("button button--secondary", tr("community.mine.see"), () => this.navigation.work(work.id))] : []),
      ])));
      list.replaceChildren(...rows);
      status.textContent = rows.length ? "" : tr(kind === "book" ? "community.mine.emptyBooks" : "community.mine.emptyComics");
    };

    const paintBlocks = async (): Promise<void> => {
      const blocked = await this.community.api.blocks().catch(() => []);
      if (!blocked.length) { blocks.replaceChildren(); return; }
      blocks.replaceChildren(el("h2", "community-section-title", tr("community.mine.blocked")), ...blocked.map(person => {
        const row = el("div", "community-mine__blocked"); row.append(el("span", undefined, person.penName ?? tr("community.comments.reader")),
          button("link-button", tr("community.unblock"), () => void this.community.api.block(person.uid, false).then(() => paintBlocks())));
        return row;
      }));
    };

    const refresh = async (): Promise<void> => {
      status.textContent = tr("community.loading");
      await this.studio.idle();
      projects = await this.studio.projects.list();
      await paintProfile();
      works = closed ? [] : await this.community.api.mine().catch(() => []);
      await paintList();
      if (!closed) await paintBlocks();
    };
    paintTabs(); void refresh();
    return root;
  }

  private row(title: string, date: string, work: CommunityWork | null, buttons: HTMLElement[]): HTMLElement {
    const row = el("article", "community-mine__row");
    const info = el("div", "community-mine__info");
    info.append(el("strong", "community-mine__title", title), el("span", "community-dialog__help", date));
    const state = el("div", "community-mine__state");
    state.append(work ? statusChip(work.status) : el("span", "community-chip", tr("community.mine.notPublished")));
    if (work?.reviewNote && work.status === "rejected") state.append(el("span", "community-dialog__help", tr("community.reviewNote", { note: reviewNoteText(work.reviewNote) })));
    const actions = el("div", "community-mine__actions"); actions.append(...buttons);
    row.append(info, state, actions);
    return row;
  }
}
