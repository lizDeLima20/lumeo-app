// The reader's page and its floating buttons, with the app's real stylesheets and toolbar:
// ?page=sheet (one text page, as on Android), ?page=image (a scanned page), ?page=spread (an open book).
import { alignReaderChrome } from "../../src/reader/ReaderChromeAlignment";
import { ReaderToolbar } from "../../src/views/ReaderToolbar";
import { I18nManager } from "../../src/i18n/I18nManager";

const params = new URLSearchParams(location.search), kind = params.get("page") ?? "sheet";
await I18nManager.shared.initialize().catch(() => undefined);
await I18nManager.shared.setLocale((params.get("lang") ?? "pt-BR") as "pt-BR").catch(() => undefined);
document.body.classList.add("reader-mode");
const app = document.getElementById("app")!;
const reader = document.createElement("section"); reader.className = "reader reader--controls-visible"; reader.dataset.readerTheme = "paper"; reader.dataset.native = "android";
const stage = document.createElement("div"); stage.className = "reader-stage";
const text = (): HTMLElement[] => {
  const heading = document.createElement("h2"); heading.className = "reader-heading"; heading.textContent = "Capítulo 1";
  return [heading, ...Array.from({ length: 6 }, () => { const p = document.createElement("p"); p.className = "reader-paragraph"; p.textContent = "Era uma vez uma leitora que atravessava a cidade com um livro aberto, lendo entre uma parada e outra."; return p; })];
};
if (kind === "image") {
  const canvas = document.createElement("canvas"); canvas.className = "reader-page"; canvas.width = 600; canvas.height = 848;
  canvas.style.width = "min(92vw, calc((100dvh - 5rem) / 1.414))"; canvas.style.height = "auto"; stage.append(canvas);
} else {
  stage.classList.add("reader-stage--reflow");
  const pages = document.createElement("div"); pages.className = "reflow-pages";
  if (kind === "spread") {
    // The same structure the reader builds (and PageBoxMeasure copies): arrows around an open book.
    const desk = document.createElement("div"); desk.className = "desktop-book-reader";
    const book = document.createElement("div"); book.className = "open-book-layout";
    for (const side of ["left", "right"]) { const page = document.createElement("article"); page.className = `open-book-page open-book-page--${side}`; page.append(...text()); book.append(page); }
    const arrow = (label: string): HTMLButtonElement => { const button = document.createElement("button"); button.className = "open-book-arrow"; button.type = "button"; button.setAttribute("aria-label", label); button.textContent = label === "Anterior" ? "‹" : "›"; return button; };
    desk.append(arrow("Anterior"), book, arrow("Próxima")); pages.append(desk);
  } else {
    const sheet = document.createElement("article"); sheet.className = "reflow-sheet reflow-sheet--current"; sheet.append(...text()); pages.append(sheet);
  }
  stage.append(pages);
}
reader.append(stage); app.append(reader);
// mount() replaces its container's content: the buttons get one of their own (they are fixed anyway).
const controls = document.createElement("div"); reader.append(controls);
new ReaderToolbar("Um título de livro bem comprido para testar a barra do leitor", new Proxy({}, { get: () => () => undefined }) as never).mount(controls);
const align = (): void => alignReaderChrome(reader, stage);
requestAnimationFrame(() => { align(); setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 150); });
addEventListener("resize", align);
