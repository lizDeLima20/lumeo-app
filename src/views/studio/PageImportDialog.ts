import type { LumeoStudio } from "../../studio/LumeoStudio";
import { formatPageRange, importPages, PAGE_FILE_ACCEPT, parsePageRange, type PageSourceList } from "../../studio/media/StudioPageImporter";
import type { VisualPage } from "../../studio/visual/VisualDocument";
import { button, el, labelled, tr } from "./StudioDom";

/** Where the pages go: after the page being edited, or at the end of the comic. */
export type PageImportPlace = "after" | "end";
export interface PageImportResult { pages: VisualPage[]; place: PageImportPlace; failed: number }

/** The device's picker for pages: PDF, PNG, JPG, WebP, CBZ, CBR (several at once). */
export function pickPageFiles(): Promise<File[]> {
  return new Promise(resolve => {
    // In the page (hidden) while the picker is open: some browsers only report the choice of an attached input.
    const input = el("input"); input.type = "file"; input.accept = PAGE_FILE_ACCEPT; input.multiple = true; input.hidden = true;
    const done = (files: File[]): void => { input.remove(); resolve(files); };
    input.addEventListener("change", () => done([...(input.files ?? [])]), { once: true });
    input.addEventListener("cancel", () => done([]), { once: true });
    document.body.append(input);
    input.click();
  });
}

/**
 * "Importar páginas": the pages of the files chosen (or dropped), each one a small picture with a
 * check box; all come checked. The author can uncheck some, type a list ("1-3, 5"), choose where
 * they go, and bring them in. The pages are read one by one, so a long PDF never fills the memory.
 */
export class PageImportDialog {
  private readonly urls: string[] = [];
  private observer: IntersectionObserver | null = null;
  private running: AbortController | null = null;

  public constructor(private readonly studio: LumeoStudio, private readonly onImage: (id: string) => Promise<void>) {}

  /** Resolves with the pages brought in, or null when the author closes the window. */
  public async open(files: readonly File[]): Promise<PageImportResult | null> {
    const dialog = el("dialog", "catalog-genre-dialog studio-visual-dialog page-import");
    const panel = el("section", "catalog-genre-dialog__panel studio-visual-dialog__panel page-import__panel");
    const head = el("header", "studio-visual-dialog__head");
    const title = el("h2", "studio-panel__title", tr("studio.import.title"));
    const close = button("button button--secondary", tr("studio.import.cancel"), () => dialog.close());
    head.append(title, close);
    const status = el("p", "studio-panel__note page-import__status"); status.setAttribute("role", "status");
    panel.append(head, status); dialog.append(panel); document.body.append(dialog); dialog.showModal();
    status.textContent = tr("studio.import.reading");

    let opened: { source: PageSourceList; skipped: string[] };
    try { opened = await (await import("../../studio/media/BrowserPageSources")).openPageSources(files); }
    catch { status.textContent = tr("studio.import.unreadable"); return this.wait(dialog, () => null); }
    const { source, skipped } = opened;
    if (source.count === 0) { status.textContent = tr("studio.import.unreadable"); await source.close(); return this.wait(dialog, () => null); }

    const chosen = new Set(Array.from({ length: source.count }, (_, index) => index));
    const range = el("input", "input page-import__range"); range.inputMode = "numeric"; range.placeholder = tr("studio.import.rangePlaceholder");
    const place = el("select", "input");
    for (const [value, key] of [["after", "studio.import.placeAfter"], ["end", "studio.import.placeEnd"]] as const) {
      const option = el("option", undefined, tr(key)); option.value = value; place.append(option);
    }
    const submit = button("button button--primary page-import__submit", "", () => void run());
    const all = button("button button--secondary", tr("studio.import.selectAll"), () => { for (let index = 0; index < source.count; index++) chosen.add(index); paint(); });
    const none = button("button button--secondary", tr("studio.import.selectNone"), () => { chosen.clear(); paint(); });
    const grid = el("ol", "page-import__grid"); grid.setAttribute("aria-label", tr("studio.import.pages"));
    const boxes: HTMLInputElement[] = [];
    this.observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { this.observer?.unobserve(entry.target); void this.thumbnail(source, entry.target as HTMLElement); }
    }, { root: grid, rootMargin: "200px" });
    for (let index = 0; index < source.count; index++) {
      const item = el("li", "page-import__item"); item.dataset.index = String(index);
      const label = el("label", "page-import__page");
      const box = el("input"); box.type = "checkbox"; box.checked = true;
      box.setAttribute("aria-label", tr("studio.import.pageLabel", { page: index + 1, total: source.count }));
      box.addEventListener("change", () => { if (box.checked) chosen.add(index); else chosen.delete(index); paint(false); });
      boxes.push(box);
      label.append(el("span", "page-import__thumb"), box, el("span", "page-import__number", String(index + 1)));
      item.append(label); grid.append(item); this.observer.observe(item);
    }
    range.addEventListener("input", () => {
      const pages = parsePageRange(range.value, source.count);
      if (!range.value.trim()) return;
      chosen.clear(); pages.forEach(page => chosen.add(page)); paint(false);
    });
    const paint = (writeRange = true): void => {
      boxes.forEach((box, index) => { box.checked = chosen.has(index); box.closest(".page-import__item")?.classList.toggle("is-chosen", box.checked); });
      if (writeRange) range.value = chosen.size === source.count ? "" : formatPageRange([...chosen]);
      submit.textContent = tr("studio.import.submit", { count: chosen.size }); submit.disabled = chosen.size === 0 || Boolean(this.running);
    };
    const tools = el("div", "page-import__tools");
    tools.append(all, none, labelled(tr("studio.import.range"), range, "studio-field page-import__range-field"), labelled(tr("studio.import.place"), place, "studio-field"));
    const footer = el("footer", "page-import__footer"); footer.append(submit);
    status.textContent = tr("studio.import.found", { count: source.count, name: source.name }) + (skipped.length ? ` ${tr("studio.import.skipped", { names: skipped.join(", ") })}` : "");
    panel.append(tools, grid, footer);
    paint();

    let result: PageImportResult | null = null;
    const run = async (): Promise<void> => {
      if (this.running || chosen.size === 0) return;
      const job = new AbortController(); this.running = job; paint(false);
      [all, none, range, place].forEach(control => { control.disabled = true; });
      try {
        const done = await importPages(source, [...chosen].sort((a, b) => a - b), this.studio.importer, {
          signal: job.signal, onImage: this.onImage,
          onProgress: progress => { status.textContent = tr("studio.import.progress", { done: progress.done, total: progress.total }); },
        });
        result = { pages: done.pages, place: place.value === "end" ? "end" : "after", failed: done.failed.length };
        dialog.close();
      } catch {
        if (!job.signal.aborted) status.textContent = tr("studio.import.failed");
      } finally {
        this.running = null;
        [all, none, range, place].forEach(control => { control.disabled = false; });
        if (dialog.open) paint(false);
      }
    };
    return this.wait(dialog, () => result, () => source.close());
  }

  private async thumbnail(source: PageSourceList, item: HTMLElement): Promise<void> {
    const slot = item.querySelector<HTMLElement>(".page-import__thumb"), index = Number(item.dataset.index);
    if (!slot) return;
    try {
      const url = URL.createObjectURL(await source.preview(index, 260)); this.urls.push(url);
      const image = el("img"); image.alt = ""; image.src = url; image.decoding = "async"; slot.replaceChildren(image);
    } catch { slot.textContent = "?"; }
  }

  /** Waits for the window to close: everything it held is released. */
  private wait(dialog: HTMLDialogElement, result: () => PageImportResult | null, release?: () => Promise<void>): Promise<PageImportResult | null> {
    return new Promise(resolve => {
      dialog.addEventListener("close", () => {
        this.running?.abort(); this.observer?.disconnect(); this.observer = null;
        this.urls.splice(0).forEach(url => URL.revokeObjectURL(url));
        void (release?.() ?? Promise.resolve()).finally(() => { dialog.remove(); resolve(result()); });
      }, { once: true });
    });
  }
}
