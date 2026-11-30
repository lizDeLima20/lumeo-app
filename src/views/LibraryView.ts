import { AppState } from "../core/AppState";
import { GenreShelf } from "../components/GenreShelf";
import { ComicGenreShelf } from "../components/ComicGenreShelf";
import { BaseView } from "./BaseView";
import type { ShelfRename } from "../components/ShelfRename";

export class LibraryView extends BaseView {
  public constructor(
    private readonly state: AppState,
    private readonly onGenreOpen: (genreId: string) => void,
    private readonly onBookOpen: (bookId: string) => void,
    private readonly onBookDelete?: (bookId: string) => void | Promise<void>,
    /** Holding a shelf's name renames it. */
    private readonly onGenreRename?: ShelfRename,
  ) {
    super();
  }

  public render(): HTMLElement {
    const section = this.createElement("section", "library page-shell");
    const heading = this.createElement("div", "page-heading");
    heading.append(
      this.createElement("h1", "page-title", this.t("ui.library.title")),
      this.createElement("p", "page-subtitle", this.t("ui.library.subtitle")),
    );
    // No search field on the shelves (2026-11-21): Explorar Livros and Explorar HQs keep theirs.
    section.append(heading);

    if (!this.state.genres.length) {
      section.append(this.createElement("p", "empty-state", this.t("ui.library.noGenres")));
      return section;
    }

    this.state.genres.forEach((genre) => { const books = this.state.library.findBooksByGenre(genre.id);
      if (!GenreShelf.shouldRender(books)) return;
      // Comics are shelved by their Drive collection; any genre holding a single book keeps the ordinary shelf.
      section.append(ComicGenreShelf.handles(books) ? new ComicGenreShelf(genre, books, this.onGenreOpen, this.onBookOpen, this.onBookDelete, this.onGenreRename).render()
        : new GenreShelf(genre, books, this.onGenreOpen, this.onBookOpen, this.onBookDelete, this.onGenreRename).render()); });
    if (!section.querySelector(".genre-shelf")) section.append(this.createElement("p", "empty-state", this.t("ui.library.addFirst")));
    return section;
  }
}
