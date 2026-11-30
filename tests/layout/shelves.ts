// "Minha Biblioteca" as the reader has it: book genres and a comics genre with its collections, the
// real LibraryView, stylesheets and 3D books. ?locale=pt-BR&theme=light. window.shelves measures it.
import { AppState } from "../../src/core/AppState";
import { I18nManager, type SupportedLocale } from "../../src/i18n/I18nManager";
import { Book } from "../../src/models/Book";
import { Genre } from "../../src/models/Genre";
import { LibraryView } from "../../src/views/LibraryView";
import { covers } from "./fixtures";
import { retitledCatalogBooks } from "../../src/services/DriveCatalogTitles";

const params = new URLSearchParams(location.search), locale = (params.get("locale") ?? "pt-BR") as SupportedLocale;
const i18n = I18nManager.shared;
(i18n as unknown as { repository: unknown }).repository = { load: async () => locale, save: async () => undefined };
await i18n.initialize(locale);
document.documentElement.dataset.theme = params.get("theme") ?? "light";
// ?sizes=1: covers of every shape (tall, wide, square, very narrow, huge), so books of different sizes share a shelf.
const shapes = [covers.tall, covers.wide, covers.square, covers.skinny, covers.huge]; let shape = 0;
const coverFor = () => params.get("sizes") === "1" ? shapes[shape++ % shapes.length] : (covers as Record<string, string>).portrait;
const book = (id: string, title: string, genreId: string, extra: object = {}) => new Book({ id, title, author: "Autor de Teste", genreId, cover: coverFor(), fileType: "pdf", fileName: `${id}.pdf`, fileSize: 1_500_000, mimeType: "application/pdf", readingStatus: "reading", progressPercent: 37, ...extra });
const comic = (id: string, title: string, series: string) => book(id, title, "g4", { contentType: "comic", fileType: "cbz", collectionPath: "", series });
const state = new AppState();
state.library.replaceGenres([new Genre("g1", "Romance", new Date(), false), new Genre("g2", "Autoajuda", new Date(), false), new Genre("g3", "Desenvolvimento pessoal", new Date(), false), new Genre("g4", "Quadrinhos", new Date(), false, "folder")]);
state.library.replaceBooks([
  ...["O Jogo", "1 Milhão de Motivos Para Casar", "Orgulho e Preconceito"].map((title, index) => book(`r${index}`, title, "g1")),
  ...["Hábitos Atômicos", "O Poder do Hábito", "Mindset", "Essencialismo", "Foco"].map((title, index) => book(`a${index}`, title, "g2")),
  book("d0", "Como Fazer Amigos e Influenciar Pessoas", "g3"),
  ...["Vingadores 1", "Vingadores 2", "Vingadores 3"].map((title, index) => comic(`v${index}`, title, "Vingadores")),
  ...["Batman 1", "Batman 2"].map((title, index) => comic(`dc${index}`, title, "DC")),
  ...["Homem-Aranha 1", "Homem-Aranha 2", "Homem-Aranha 3", "Homem-Aranha 4"].map((title, index) => comic(`m${index}`, title, "Marvel")),
]);
// ?catalog=1: books downloaded from a Lumeo-prepared Drive collection still named by their stored file
// (bk_<hash>), and Marvel comics from an ordinary folder. The app's startup repair runs before the shelves
// are drawn (App.retitleDriveCatalogBooks): only catalog titles change.
if (params.get("catalog") === "1") {
  const hashes = ["9bfeb06c41d27e5a8f3b0c9d1e2f4a6b8c0d2e4f6a8b0c2d4e6f8a0b2c4d6e8f", "4e1a7c3b9d0f2e6a8c5b7d9f1a3c5e7b9d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c", "7d9f1a3c5e7b9d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c4e1a7c3b9d0f2e6a8c5b"];
  const real = ["Dom Casmurro", "Memórias Póstumas de Brás Cubas", "O Alienista"];
  state.library.replaceGenres([...state.genres, new Genre("g5", "Clássicos", new Date(), false)]);
  const downloaded = hashes.map((hash, index) => book(`c${index}`, `bk ${hash}`, "g5", { fileType: "epub", fileName: `bk_${hash}.epub`, mimeType: "application/epub+zip", catalogBookId: `drive:C${index}`, sourceVersion: "v1" }));
  const marvel = state.books.filter(item => item.series === "Marvel").map((item, index) => new Book({ ...item, catalogBookId: `drive:M${index}` } as never));
  state.library.replaceBooks([...state.books.filter(item => item.series !== "Marvel"), ...marvel, ...downloaded]);
  const entries = [...hashes.map((hash, index) => ({ sourceId: "s1", fileId: `C${index}`, name: `bk_${hash}.epub`, mimeType: "application/epub+zip", genre: "Clássicos", thumbnailUrl: "", title: real[index], fromCatalog: true })),
    ...marvel.map((item, index) => ({ sourceId: "s2", fileId: `M${index}`, name: `${item.title}.cbz`, mimeType: "application/vnd.comicbook+zip", genre: "Quadrinhos", thumbnailUrl: "" }))];
  const retitled = params.get("repair") === "0" ? [] : retitledCatalogBooks(state.books, entries), byId = new Map(retitled.map(item => [item.id, item]));
  state.library.replaceBooks(state.books.map(item => byId.get(item.id) ?? item));
  (window as unknown as { catalogExpect: unknown }).catalogExpect = { titles: real, marvel: marvel.map(item => item.title), retitled: retitled.length };
}
new LibraryView(state, () => undefined, () => undefined).mount(document.getElementById("app")!);

const rect = (element: Element | null) => element ? element.getBoundingClientRect() : null;
(window as unknown as { shelves: unknown }).shelves = {
  /** Every shelf top to bottom: where its books are drawn, its board, its plaque, and the gap to the next row. */
  measure() {
    const stages = [...document.querySelectorAll<HTMLElement>(".shelf-stage")];
    const rows = stages.map(stage => {
      const books = [...stage.querySelectorAll<HTMLElement>(".book-card")].map(card => card.getBoundingClientRect()).filter(box => box.height > 0);
      const top = Math.min(...books.map(box => box.top)), bottom = Math.max(...books.map(box => box.bottom));
      const board = rect(stage.querySelector(".shelf-board")), stageBox = stage.getBoundingClientRect();
      const plaque = stage.querySelector<HTMLElement>(".shelf-plaque"), plaqueBox = rect(plaque);
      const front = rect(stage.querySelector(".shelf-board__front"));
      return { label: plaque?.textContent?.trim() ?? "", stageTop: Math.round(stageBox.top), stageBottom: Math.round(stageBox.bottom), bookTop: Math.round(top), bookBottom: Math.round(bottom),
        bookHeight: Math.round(bottom - top), boardTop: Math.round(board?.top ?? 0), boardBottom: Math.round(board?.bottom ?? 0),
        plaque: plaqueBox ? { top: Math.round(plaqueBox.top), bottom: Math.round(plaqueBox.bottom), left: Math.round(plaqueBox.left), right: Math.round(plaqueBox.right), width: Math.round(plaqueBox.width), height: Math.round(plaqueBox.height),
          fits: plaque!.scrollWidth <= plaque!.clientWidth + 1, onFront: front ? plaqueBox.top >= front.top - 2 && plaqueBox.bottom <= front.bottom + 6 : false,
          fontSize: parseFloat(getComputedStyle(plaque!).fontSize) } : null };
    });
    // Empty space between one shelf's board and the tallest book of the next one.
    const gaps = rows.slice(1).map((row, index) => row.bookTop - rows[index]!.boardBottom);
    // Separate headings still drawn above shelves (the plaque should name the section instead).
    const headings = [...document.querySelectorAll<HTMLElement>(".genre-shelf__title, .comic-shelf-row__title")].filter(element => { const box = element.getBoundingClientRect(), style = getComputedStyle(element); return box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !element.closest(".shelf-plaque") && !element.classList.contains("shelf-plaque"); }).map(element => element.textContent?.trim());
    const plaques = [...document.querySelectorAll<HTMLElement>(".shelf-plaque")];
    // A plaque never sits over a book or its tap area.
    const covering = plaques.filter(plaque => { const box = plaque.getBoundingClientRect(); return [...document.querySelectorAll<HTMLElement>(".book-card")].some(card => { const c = card.getBoundingClientRect(); return box.left < c.right && box.right > c.left && box.top < c.bottom - 4 && box.bottom > c.top + 4; }); }).map(plaque => plaque.textContent?.trim());
    const overlapping = rows.slice(1).filter((row, index) => row.bookTop < rows[index]!.boardBottom - 1).map(row => row.label);
    return { rows, gaps, headings, covering, overlapping, documentHeight: document.documentElement.scrollHeight, viewport: innerHeight };
  },
};
(window as unknown as { shelves: Record<string, unknown> }).shelves.chain = () => {
  // From the first shelf's board down to the books of the second: where each pixel of the gap comes from.
  const sections = [...document.querySelectorAll<HTMLElement>(".genre-shelf")], first = sections[0]!, second = sections[1]!;
  const stage = first.querySelector(".shelf-stage")!, nextStage = second.querySelector(".shelf-stage")!, board = stage.querySelector(".shelf-board")!;
  const viewport = nextStage.querySelector<HTMLElement>(".book-shelf__viewport")!, track = nextStage.querySelector<HTMLElement>(".book-shelf")!, card = nextStage.querySelector(".book-card")!;
  const heading = second.querySelector(".genre-shelf__title"), parent = getComputedStyle(first.parentElement!);
  return { boardBottom: Math.round(board.getBoundingClientRect().bottom), stageBottom: Math.round(stage.getBoundingClientRect().bottom), sectionBottom: Math.round(first.getBoundingClientRect().bottom),
    nextSectionTop: Math.round(second.getBoundingClientRect().top), headingTop: Math.round(heading?.getBoundingClientRect().top ?? 0), headingBottom: Math.round(heading?.getBoundingClientRect().bottom ?? 0),
    nextStageTop: Math.round(nextStage.getBoundingClientRect().top), viewportPaddingTop: getComputedStyle(viewport).paddingTop, trackTop: Math.round(track.getBoundingClientRect().top), trackMinHeight: getComputedStyle(track).minHeight,
    bookTop: Math.round(card.getBoundingClientRect().top), bookBottom: Math.round(card.getBoundingClientRect().bottom), trackBottom: Math.round(track.getBoundingClientRect().bottom),
    stagePaddingBottom: getComputedStyle(stage).paddingBottom, parentGap: parent.rowGap, parentClass: first.parentElement!.className, sectionMargin: getComputedStyle(second).marginTop };
};
(window as unknown as { shelves: Record<string, unknown> }).shelves.focus = async () => {
  // A book of the second shelf brought forward: its label must stay clear of the shelf above.
  const second = [...document.querySelectorAll<HTMLElement>(".shelf-stage")][1]!, previousBoard = [...document.querySelectorAll<HTMLElement>(".shelf-stage")][0]!.querySelector(".shelf-board")!;
  second.querySelector<HTMLElement>(".book-card")!.click(); await new Promise(resolve => setTimeout(resolve, 900));
  const label = second.querySelector(".book-focus-label"), card = second.querySelector(".book-card--focused, .book-card")!;
  return { label: label ? { top: Math.round(label.getBoundingClientRect().top), bottom: Math.round(label.getBoundingClientRect().bottom), text: label.textContent } : null,
    previousBoardBottom: Math.round(previousBoard.getBoundingClientRect().bottom), stageTop: Math.round(second.getBoundingClientRect().top), cardTop: Math.round(card.getBoundingClientRect().top) };
};
(window as unknown as { shelves: Record<string, unknown> }).shelves.texts = async (bookIds: string[]) => {
  const out: Record<string, { card: string; spine: string; focus: string; aria: string }> = {};
  for (const id of bookIds) {
    const card = document.querySelector<HTMLElement>(`.book-card[data-book-id="${id}"]`); if (!card) { out[id] = { card: "", spine: "", focus: "", aria: "" }; continue; }
    card.scrollIntoView({ block: "center", inline: "center" }); card.click(); await new Promise(resolve => setTimeout(resolve, 900));
    const stage = card.closest(".shelf-stage"), label = stage?.querySelector(".book-focus-label");
    out[id] = { card: card.querySelector(".book-card__title")?.textContent ?? "", spine: [...card.querySelectorAll(".book-3d strong, .book-spine strong")].map(node => node.textContent).join(" | "),
      focus: label?.textContent ?? "", aria: [card.getAttribute("aria-label") ?? "", ...[...card.querySelectorAll("[aria-label]")].map(node => node.getAttribute("aria-label") ?? "")].join(" | ") };
    document.body.click(); await new Promise(resolve => setTimeout(resolve, 400));
  }
  return { out, bodyHasCode: /bk[ _][0-9a-f]{6}/i.test(document.body.innerText) };
};
(window as unknown as { layoutReady: boolean }).layoutReady = true;
