import type { AppState } from "../core/AppState";
import type { StudioProjectKind } from "../studio/domain/StudioProject";
import { BaseView } from "./BaseView";

export class HomeView extends BaseView {
  public constructor(private readonly state: AppState, private readonly userName: string,
    private readonly onOpenLibrary: () => void, private readonly onAddBook: () => void, private readonly onOpenAudiobooks?: () => void,
    /** Estúdio Lumeo: a new comic or book, or the Studio itself (the card's heading). */
    private readonly studio?: { open(): void; create(kind: StudioProjectKind): void }) { super(); }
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
    if (this.studio) section.append(this.studioCard(this.studio));
    return section;
  }

  /** The way into the Studio, below the library: its name, one line, and the two editors. */
  private studioCard(studio: { open(): void; create(kind: StudioProjectKind): void }): HTMLElement {
    const card = this.createElement("section", "home-studio"); card.setAttribute("aria-labelledby", "home-studio-title");
    const heading = this.createElement("button", "home-studio__heading"); heading.type = "button"; heading.id = "home-studio-title";
    heading.append(this.createElement("span", "eyebrow", this.t("studio.home.eyebrow")), this.createElement("strong", "home-studio__title", this.t("studio.home.title")));
    heading.addEventListener("click", () => studio.open());
    const buttons = this.createElement("div", "home-studio__actions");
    const comic = this.createElement("button", "button button--secondary", `💬 ${this.t("studio.home.createComic")}`); comic.type = "button"; comic.addEventListener("click", () => studio.create("comic"));
    const book = this.createElement("button", "button button--secondary", `✒ ${this.t("studio.home.createBook")}`); book.type = "button"; book.addEventListener("click", () => studio.create("book"));
    buttons.append(comic, book); card.append(heading, buttons); return card;
  }
}
