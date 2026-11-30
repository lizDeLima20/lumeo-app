import type { TranslationKey } from "../../i18n/I18nManager";
import { COMIC_BALLOON_KINDS, ComicPageLayout, type ComicBalloonKind, type ComicLayoutId, type ComicPanel, type ComicProject } from "../../studio/domain/ComicProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { StudioEditor } from "./StudioEditor";
import { button, el, labelled, tr } from "./StudioDom";

const LAYOUT_KEYS: Readonly<Record<ComicLayoutId, TranslationKey>> = {
  single: "studio.comic.layout.single", "two-rows": "studio.comic.layout.twoRows", "three-rows": "studio.comic.layout.threeRows",
  grid: "studio.comic.layout.grid", hero: "studio.comic.layout.hero",
};
const BALLOON_KEYS: Readonly<Record<ComicBalloonKind, TranslationKey>> = {
  speech: "studio.comic.balloon.speech", thought: "studio.comic.balloon.thought", caption: "studio.comic.balloon.caption",
};

/**
 * Editor de HQs: one page at a time, its layout, and each panel with its image (art drawn in
 * any app, imported from the device), what it shows and its balloons. Whole pages drawn elsewhere
 * come in at once with "Importar páginas" (one image per page). The export draws the pages.
 */
export class ComicEditor extends StudioEditor<ComicProject> {
  private pageIndex = 0;
  private readonly note = el("p", "studio-panel__note");

  public constructor(project: ComicProject, studio: LumeoStudio, onBack: () => void) { super(project, studio, onBack); this.note.setAttribute("role", "status"); }

  protected className(): string { return "studio-comic-editor"; }

  protected paintBody(): void {
    const pages = this.project.pages;
    this.pageIndex = Math.min(Math.max(0, this.pageIndex), pages.length - 1);
    const page = this.project.pageAt(this.pageIndex);

    const nav = el("div", "studio-comic-editor__pages");
    const previous = button("studio-round-button", "‹", () => { this.pageIndex--; this.paintBody(); });
    previous.setAttribute("aria-label", tr("studio.comic.previousPage")); previous.disabled = this.pageIndex === 0;
    const next = button("studio-round-button", "›", () => { this.pageIndex++; this.paintBody(); });
    next.setAttribute("aria-label", tr("studio.comic.nextPage")); next.disabled = this.pageIndex >= pages.length - 1;
    const counter = el("span", "studio-comic-editor__counter", tr("studio.comic.page", { current: this.pageIndex + 1, total: pages.length }));
    nav.append(previous, counter, next);

    const tools = el("div", "studio-comic-editor__tools");
    const layout = el("select", "input");
    ComicPageLayout.all.forEach(item => { const option = el("option", undefined, tr(LAYOUT_KEYS[item.id])); option.value = item.id; option.selected = item === page.layout; layout.append(option); });
    layout.addEventListener("change", () => { this.project.changeLayout(page.id, ComicPageLayout.from(layout.value)); this.changed(); this.paintBody(); });
    tools.append(labelled(tr("studio.comic.layout"), layout),
      button("button button--secondary", tr("studio.comic.addPage"), () => { this.project.addPage(this.pageIndex); this.pageIndex++; this.changed(); this.paintBody(); }),
      button("button button--danger", tr("studio.comic.removePage"), () => {
        if (!page.isBlank() && !window.confirm(tr("studio.comic.removePageConfirm"))) return;
        this.project.removePage(page.id); this.changed(); this.paintBody();
      }));

    const order = el("div", "studio-panel__actions studio-comic-editor__order");
    const earlier = button("button button--secondary", tr("studio.comic.moveEarlier"), () => { this.project.movePage(page.id, -1); this.pageIndex--; this.changed(); this.paintBody(); });
    earlier.disabled = this.pageIndex === 0;
    const later = button("button button--secondary", tr("studio.comic.moveLater"), () => { this.project.movePage(page.id, 1); this.pageIndex++; this.changed(); this.paintBody(); });
    later.disabled = this.pageIndex >= pages.length - 1;
    const importPages = button("button button--primary", tr("studio.comic.importPages"), () => void (async () => {
      this.note.textContent = "";
      const ids = await this.importImages(true, this.note);
      if (ids.length === 0) return;
      const added = this.project.addImagePages(ids, this.pageIndex);
      this.pageIndex = this.project.pages.indexOf(added[0]!); this.changed(); this.paintBody();
      this.note.textContent = tr("studio.comic.pagesImported", { count: ids.length });
    })());
    order.append(importPages, earlier, later);

    const sheet = el("div", "studio-comic-page"); sheet.dataset.layout = page.layout.id;
    page.panels.forEach((panel, index) => sheet.append(this.panel(panel, index)));
    this.body.replaceChildren(nav, tools, order, this.note, sheet);
  }

  private panel(panel: ComicPanel, index: number): HTMLElement {
    const cell = el("article", "studio-comic-panel");
    cell.append(el("h3", "studio-comic-panel__title", tr("studio.comic.panel", { number: index + 1 })));
    const art = el("div", "studio-comic-panel__art");
    const paintArt = (): void => {
      art.replaceChildren();
      if (panel.imageId) {
        const image = el("img"); image.alt = tr("studio.comic.panelImage", { number: index + 1 }); image.loading = "lazy";
        void this.urls.forImage(this.studio.images, panel.imageId).then(url => { image.src = url; });
        const fit = button("link-button", tr(panel.fit === "cover" ? "studio.comic.fitContain" : "studio.comic.fitCover"), () => { panel.fit = panel.fit === "cover" ? "contain" : "cover"; this.project.edited(); this.changed(); paintArt(); });
        const remove = button("link-button", tr("studio.comic.removeImage"), () => { this.project.setPanelImage(panel, null); this.changed(); paintArt(); });
        image.dataset.fit = panel.fit;
        const row = el("div", "studio-comic-panel__art-actions"); row.append(fit, remove);
        art.append(image, row);
      } else {
        art.append(button("button button--secondary studio-comic-panel__pick", tr("studio.comic.addImage"), () => void (async () => {
          this.note.textContent = "";
          const [id] = await this.importImages(false, this.note);
          if (id) { this.project.setPanelImage(panel, id); this.changed(); paintArt(); }
        })()));
      }
    };
    paintArt();
    const description = el("textarea", "input studio-comic-panel__description"); description.rows = 2; description.value = panel.description;
    description.addEventListener("input", () => { panel.description = description.value; this.project.edited(); this.changed(); });
    const balloons = el("div", "studio-comic-panel__balloons");
    const paintBalloons = (): void => {
      balloons.replaceChildren(...panel.balloons.map(balloon => {
        const row = el("div", "studio-balloon"); row.dataset.kind = balloon.kind;
        const kind = el("select", "input studio-balloon__kind"); kind.setAttribute("aria-label", tr("studio.comic.balloonKind"));
        COMIC_BALLOON_KINDS.forEach(value => { const option = el("option", undefined, tr(BALLOON_KEYS[value])); option.value = value; option.selected = value === balloon.kind; kind.append(option); });
        const speaker = el("input", "input studio-balloon__speaker"); speaker.value = balloon.speaker; speaker.placeholder = tr("studio.comic.speaker");
        speaker.setAttribute("aria-label", tr("studio.comic.speaker")); speaker.hidden = balloon.kind === "caption";
        const text = el("textarea", "input studio-balloon__text"); text.rows = 2; text.value = balloon.body; text.setAttribute("aria-label", tr("studio.comic.balloonText"));
        const remove = button("studio-round-button studio-balloon__remove", "×", () => { this.project.removeBalloon(panel, balloon.id); this.changed(); paintBalloons(); });
        remove.setAttribute("aria-label", tr("studio.comic.removeBalloon"));
        kind.addEventListener("change", () => { balloon.kind = kind.value as ComicBalloonKind; row.dataset.kind = balloon.kind; speaker.hidden = balloon.kind === "caption"; this.project.edited(); this.changed(); });
        speaker.addEventListener("input", () => { balloon.speaker = speaker.value; this.project.edited(); this.changed(); });
        text.addEventListener("input", () => { balloon.body = text.value; this.project.edited(); this.changed(); });
        row.append(kind, speaker, remove, text);
        return row;
      }));
    };
    paintBalloons();
    cell.append(art, labelled(tr("studio.comic.panelDescription"), description), balloons,
      button("link-button studio-comic-panel__add", tr("studio.comic.addBalloon"), () => { this.project.addBalloon(panel); this.changed(); paintBalloons(); }));
    return cell;
  }
}
