import { comingSoon } from "../features/ComingSoon";
import type { AppState } from "../core/AppState";
import { BaseView } from "./BaseView";

export class HomeView extends BaseView {
  public constructor(private readonly state: AppState, private readonly userName: string,
    private readonly onOpenLibrary: () => void, private readonly onAddBook: () => void, private readonly onOpenAudiobooks?: () => void,
    /** Comunidade Lumeo: its works (the card's heading and "Explorar") and the author's own ("Minhas obras"). */
    private readonly community?: { open(): void; mine(): void }) { super(); }
  public render(): HTMLElement {
    const section = this.createElement("section", "home-view"); const copy = this.createElement("div", "home-copy");
    const saved=this.t("ui.home.booksSaved",{count:this.state.books.length}).split("|")[this.state.books.length===1?0:1]??"";
    copy.append(this.createElement("span", "eyebrow", this.t("ui.greeting.hello",{name:this.userName})), this.createElement("h1", "home-title", this.t("ui.home.title")),
      this.createElement("p", "page-subtitle", `${saved} ${this.t("ui.home.booksSavedSuffix")}`));
    const stage = this.createElement("div", "book-stage"); const book = this.createElement("button", "closed-book");
    book.type = "button"; book.setAttribute("aria-label", this.t("ui.home.openLibrary"));
    const front = this.createElement("span", "closed-book__front"); front.append(this.createElement("span", "closed-book__mark", "L"), this.createElement("strong", undefined, this.t("ui.home.myLibrary")));
    book.append(front, this.createElement("span", "closed-book__pages"), this.createElement("span", "closed-book__back"));
    book.addEventListener("click", () => { book.classList.add("closed-book--opening"); window.setTimeout(this.onOpenLibrary, 420); });
    stage.append(book, this.createElement("span", "book-stage__hint", this.t("ui.home.openHint")));
    const actions = this.createElement("div", "home-actions");
    const add = this.createElement("button", "button button--secondary", this.t("ui.home.addBook")); add.type = "button"; add.addEventListener("click", this.onAddBook);
    actions.append(add);
    if (this.onOpenAudiobooks) {
      const audiobooks = this.createElement("button", "link-button home-actions__audiobooks", `🎧 ${this.t("ui.home.audiobooks")}`);
      audiobooks.type = "button"; audiobooks.addEventListener("click", this.onOpenAudiobooks); actions.append(audiobooks);
    }
    section.append(copy, stage, actions);
    if (this.community) section.append(this.communityCard(this.community));
    return section;
  }

  /** The way into the Community, below the library: its name, one line, and its two doors. */
  private communityCard(community: { open(): void; mine(): void }): HTMLElement {
    const card = this.createElement("section", "home-community"); card.setAttribute("aria-labelledby", "home-community-title");
    const heading = this.createElement("button", "home-community__heading"); heading.type = "button"; heading.id = "home-community-title";
    heading.append(this.createElement("span", "eyebrow", this.t("community.home.eyebrow")), this.createElement("strong", "home-community__title", this.t("community.home.title")));
    const buttons = this.createElement("div", "home-community__actions");
    const explore = this.createElement("button", "button button--secondary", `✦ ${this.t("community.home.explore")}`); explore.type = "button";
    const mine = this.createElement("button", "button button--secondary", `✎ ${this.t("community.home.mine")}`); mine.type = "button";
    buttons.append(explore, mine); card.append(heading, buttons);
    // Not released yet (src/features/ComingSoon.ts): shown with "Em breve", nothing opens.
    if (comingSoon("community")) {
      heading.append(this.createElement("span", "soon-badge", this.t("community.soon")));
      [heading, explore, mine].forEach(button => { button.disabled = true; button.setAttribute("aria-disabled", "true"); });
      card.classList.add("home-community--soon");
      return card;
    }
    heading.addEventListener("click", () => community.open());
    explore.addEventListener("click", () => community.open());
    mine.addEventListener("click", () => community.mine());
    return card;
  }
}
