import type { AuthorPage } from "../../community/CommunityTypes";
import type { LumeoCommunity } from "../../community/LumeoCommunity";
import { BaseView } from "../BaseView";
import { avatar, button, communityErrorText, el, statusLine, tr, workCard, type CommunityNavigation } from "./CommunityDom";
import { openReportDialog } from "./ReportDialog";

/** An author's page: photo, pen name, biography, followers, the published works, follow, block and report. */
export class CommunityAuthorView extends BaseView {
  public constructor(private readonly community: LumeoCommunity, private readonly uid: string, private readonly navigation: CommunityNavigation) { super(); }

  public render(): HTMLElement {
    const root = this.createElement("section", "community-view community-author");
    const back = button("link-button community-back", tr("community.back"), () => this.navigation.feed());
    const status = statusLine(); status.textContent = tr("community.loading");
    const body = el("div", "community-author__body");
    root.append(back, status, body);
    const load = async (): Promise<void> => {
      try { const page = await this.community.api.author(this.uid); status.textContent = ""; body.replaceChildren(...this.page(page, load)); }
      catch (error) { status.textContent = communityErrorText(error); }
    };
    void load();
    return root;
  }

  private page(page: AuthorPage, reload: () => Promise<void>): HTMLElement[] {
    const head = el("header", "community-author__head");
    const info = el("div", "community-author__info");
    info.append(el("h1", "community-author__name", page.author.penName), el("p", "community-author__followers", tr("community.followers", { count: page.followers })));
    if (page.author.bio) info.append(el("p", "community-author__bio", page.author.bio));
    head.append(avatar(page.author.penName, page.author.photoUrl, "community-avatar community-avatar--large"), info);
    const actions = el("div", "community-work__actions"), note = statusLine();
    const act = (work: () => Promise<void>) => async (): Promise<void> => { try { await work(); await reload(); } catch (error) { note.textContent = communityErrorText(error); } };
    if (page.self) actions.append(button("button button--secondary", tr("community.profile.edit"), () => this.navigation.myWorks()));
    else {
      if (!page.blocked) actions.append(button(page.following ? "button button--secondary" : "button button--primary", tr(page.following ? "community.unfollow" : "community.follow"),
        () => void act(() => this.community.api.follow(page.author.uid, !page.following))()));
      actions.append(button("button button--secondary", tr(page.blocked ? "community.unblock" : "community.block"), () => void act(async () => {
        if (!page.blocked && !window.confirm(tr("community.blockConfirm", { name: page.author.penName }))) return;
        await this.community.api.block(page.author.uid, !page.blocked);
      })()));
      actions.append(button("link-button community-report", tr("community.report"), () => void openReportDialog(this.community.api, "author", page.author.uid)));
    }
    const works = el("section", "community-author__works");
    const grid = el("div", "community-grid"); grid.append(...page.works.map(work => workCard(work, () => this.navigation.work(work.id))));
    works.append(el("h2", "community-section-title", tr("community.author.works", { count: page.works.length })), page.works.length ? grid : el("p", "community-status", tr("community.author.noWorks")));
    return [head, actions, note, works];
  }
}
