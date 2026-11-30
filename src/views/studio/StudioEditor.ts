import type { StudioProject } from "../../studio/domain/StudioProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { AiAssistPanel, type AiAssistAction } from "./AiAssistPanel";
import { button, el, labelled, tr } from "./StudioDom";

/**
 * What both editors share: the bar with "‹ Estúdio" and the save state, the title, saving a
 * moment after each change (and right away when leaving) and the AI box at the bottom. A
 * subclass draws only its own content (chapters, or pages and panels) and its AI actions.
 */
export abstract class StudioEditor<P extends StudioProject> {
  private static readonly SAVE_DELAY_MS = 700;
  private timer: number | null = null;
  private saving: Promise<void> = Promise.resolve();
  private readonly status = el("span", "studio-editor__saved");
  private assist: AiAssistPanel | null = null;
  protected readonly body = el("div", "studio-editor__body");

  protected constructor(protected readonly project: P, protected readonly studio: LumeoStudio, private readonly onBack: () => void) {}

  protected abstract className(): string;
  protected abstract paintBody(): void;
  protected abstract assistActions(): readonly AiAssistAction[];

  public render(): HTMLElement {
    const root = el("section", `studio-editor ${this.className()}`);
    const bar = el("header", "studio-editor__bar");
    this.status.setAttribute("role", "status"); this.status.textContent = tr("studio.project.saved");
    bar.append(button("link-button studio-editor__back", tr("studio.project.back"), this.onBack), this.status);
    const title = el("input", "input studio-editor__title"); title.value = this.project.title; title.maxLength = 160;
    title.addEventListener("input", () => { this.project.rename(title.value); this.changed(); });
    this.paintBody();
    this.assist = new AiAssistPanel(this.studio, this.assistActions());
    root.append(bar, labelled(tr("studio.project.titleLabel"), title, "studio-field studio-editor__title-field"), this.body, this.assist.render());
    return root;
  }

  /** Called by the subclass after every edit: saves a moment later, in one write. */
  protected changed(): void {
    this.status.textContent = tr("studio.project.saving");
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; void this.save(); }, StudioEditor.SAVE_DELAY_MS);
  }

  /** Leaving the editor: what is pending is saved now; a project left blank and unnamed is not kept. */
  public async close(): Promise<void> {
    this.assist?.destroy();
    if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null; }
    await this.saving;
    if (this.untouched()) { await this.studio.projects.delete(this.project.id); return; }
    await this.save();
  }

  /** Nothing written and still the "untitled" name: a project opened by mistake. One that was only named is kept. */
  private untouched(): boolean {
    const title = this.project.title.trim();
    return this.project.isBlank() && (!title || title === tr(this.project.kind === "comic" ? "studio.project.untitledComic" : "studio.project.untitledBook"));
  }

  private save(): Promise<void> {
    this.saving = this.saving.then(() => this.studio.projects.save(this.project))
      .then(() => { this.status.textContent = tr("studio.project.saved"); })
      .catch(() => { this.status.textContent = tr("studio.project.saveFailed"); });
    return this.saving;
  }
}
