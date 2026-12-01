import type { WorkKind } from "../../community/CommunityTypes";
import { LumeoCommunity } from "../../community/LumeoCommunity";
import { BaseView } from "../BaseView";
import { button, communityErrorText, genreLabel, statusLine, tr, workCard, type CommunityNavigation } from "./CommunityDom";

type Tab = "new" | "book" | "comic" | "following";

/**
 * "Comunidade Lumeo": books and comics by independent authors, newest first, by kind or from the
 * authors the person follows, with genre filters. Only works a moderator approved appear here.
 */
export class CommunityView extends BaseView {
  private tab: Tab = "new";
  private genre: string | null = null;

  public constructor(private readonly community: LumeoCommunity, private readonly navigation: CommunityNavigation) { super(); }

  public render(): HTMLElement {
    const root = this.createElement("section", "community-view");
    const head = this.createElement("header", "community-view__head");
    head.append(this.createElement("span", "eyebrow", tr("community.eyebrow")), this.createElement("h1", "community-view__title", tr("community.title")),
      this.createElement("p", "page-subtitle", tr("community.subtitle")));
    const shortcuts = this.createElement("div", "community-view__shortcuts");
    shortcuts.append(button("button button--secondary", tr("community.myWorks"), () => this.navigation.myWorks()));
    const tabs = this.createElement("nav", "community-tabs"); tabs.setAttribute("aria-label", tr("community.tabs"));
    const status = statusLine(), genres = this.createElement("div", "community-genres"), grid = this.createElement("div", "community-grid");
    const more = button("button button--secondary community-more", tr("community.more"), () => void load(true)); more.hidden = true;
    let next: string | null = null;

    const labels: Record<Tab, string> = { new: tr("community.tab.new"), book: tr("community.tab.books"), comic: tr("community.tab.comics"), following: tr("community.tab.following") };
    const paintTabs = (): void => tabs.replaceChildren(...(Object.keys(labels) as Tab[]).map(tab => {
      const item = button("community-tabs__tab", labels[tab], () => { this.tab = tab; this.genre = null; paintTabs(); void load(false); });
      if (tab === this.tab) item.setAttribute("aria-current", "page"); return item;
    }));

    const load = async (append: boolean): Promise<void> => {
      status.textContent = tr("community.loading"); more.hidden = true;
      try {
        const kind: WorkKind | undefined = this.tab === "book" || this.tab === "comic" ? this.tab : undefined;
        const feed = await this.community.api.feed({ kind, genre: this.genre ?? undefined, scope: this.tab === "following" ? "following" : "new", before: append ? next ?? undefined : undefined });
        next = feed.next;
        const cards = feed.works.map(work => workCard(work, () => this.navigation.work(work.id)));
        if (append) grid.append(...cards); else grid.replaceChildren(...cards);
        status.textContent = grid.childElementCount === 0 ? tr(this.tab === "following" ? "community.emptyFollowing" : "community.empty") : "";
        more.hidden = !next;
        if (!append) genres.replaceChildren(...feed.genres.map(item => {
          const chip = button("community-genres__chip", `${genreLabel(item.genre)} (${item.works})`, () => { this.genre = this.genre === item.genre ? null : item.genre; void load(false); });
          chip.setAttribute("aria-pressed", String(this.genre === item.genre)); return chip;
        }));
      } catch (error) {
        grid.replaceChildren(); genres.replaceChildren(); status.textContent = communityErrorText(error);
        if (LumeoCommunity.closed(error)) root.classList.add("is-closed");
      }
    };

    void this.community.me().then(me => {
      if (me.moderator) shortcuts.append(button("button button--secondary", tr("community.moderation"), () => this.navigation.moderation()));
    }).catch(() => undefined);
    paintTabs(); void load(false);
    const demo = this.community.demo ? [this.createElement("p", "community-preview-note", tr("community.preview.note"))] : [];
    root.append(head, ...demo, shortcuts, tabs, genres, status, grid, more);
    return root;
  }
}
