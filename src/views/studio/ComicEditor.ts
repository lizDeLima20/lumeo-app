import type { TranslationKey } from "../../i18n/I18nManager";
import { COMIC_BALLOON_KINDS, ComicPageLayout, type ComicBalloonKind, type ComicLayoutId, type ComicPanel, type ComicPanelScript, type ComicProject } from "../../studio/domain/ComicProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import type { AiAssistAction } from "./AiAssistPanel";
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
 * Editor de HQs: one page at a time, its layout, and each panel with what it shows and its
 * balloons. The AI can script the whole page. This is the script stage; drawing in the panels
 * (a canvas engine such as Konva) is the next step (docs/STUDIO.md).
 */
export class ComicEditor extends StudioEditor<ComicProject> {
  private pageIndex = 0;

  public constructor(project: ComicProject, studio: LumeoStudio, onBack: () => void) { super(project, studio, onBack); }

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

    const sheet = el("div", "studio-comic-page"); sheet.dataset.layout = page.layout.id;
    page.panels.forEach((panel, index) => sheet.append(this.panel(panel, index)));
    this.body.replaceChildren(nav, tools, sheet, el("p", "studio-comic-editor__soon", tr("studio.comic.artSoon")));
  }

  private panel(panel: ComicPanel, index: number): HTMLElement {
    const cell = el("article", "studio-comic-panel");
    cell.append(el("h3", "studio-comic-panel__title", tr("studio.comic.panel", { number: index + 1 })));
    const description = el("textarea", "input studio-comic-panel__description"); description.rows = 3; description.value = panel.description;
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
    cell.append(labelled(tr("studio.comic.panelDescription"), description), balloons,
      button("link-button studio-comic-panel__add", tr("studio.comic.addBalloon"), () => { this.project.addBalloon(panel); this.changed(); paintBalloons(); }));
    return cell;
  }

  protected assistActions(): readonly AiAssistAction[] {
    return [{ label: "studio.ai.scriptPage", run: async (idea, signal) => {
      const page = this.project.pageAt(this.pageIndex);
      const script = await this.studio.assistant.scriptPage(this.project, page, idea, signal);
      return { preview: ComicEditor.preview(script), accept: { label: "studio.ai.apply", run: () => { this.project.applyScript(page.id, script); this.changed(); this.paintBody(); } } };
    } }];
  }

  private static preview(script: readonly ComicPanelScript[]): string {
    return script.map((panel, index) => [`${tr("studio.comic.panel", { number: index + 1 })}: ${panel.description}`,
      ...panel.balloons.map(balloon => `  ${balloon.speaker ? `${balloon.speaker}: ` : `(${tr(BALLOON_KEYS[balloon.kind])}) `}${balloon.body}`)].join("\n")).join("\n\n");
  }
}
