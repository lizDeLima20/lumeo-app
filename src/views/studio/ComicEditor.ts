import type { ComicProject } from "../../studio/domain/ComicProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { VisualEditorModel } from "../../studio/visual/VisualEditorModel";
import { StudioEditor } from "./StudioEditor";
import { el, tr } from "./StudioDom";
import { VisualEditorView } from "./visual/VisualEditorView";

/**
 * Editor de HQs: the comic page by page in the visual editor (Konva) - frames with art, balloons
 * with tails, texts, images, shapes, layers, pages, undo/redo, shortcuts. A comic made in the
 * first Estúdio (layouts, panels and balloons in forms) is turned into editable pages the first
 * time it opens, with nothing lost (migrateProject).
 */
export class ComicEditor extends StudioEditor<ComicProject> {
  private view: VisualEditorView | null = null;

  public constructor(project: ComicProject, studio: LumeoStudio, onBack: () => void) { super(project, studio, onBack); }

  protected className(): string { return "studio-comic-editor"; }

  protected paintBody(): void {
    this.body.replaceChildren(el("p", "studio-panel__note", tr("studio.visual.loading")));
    void this.visualDocument().then(document => {
      const model = new VisualEditorModel(document, "pages");
      this.view = new VisualEditorView(model, this.studio, () => this.visualChanged(model.document));
      this.body.replaceChildren(this.view.render());
    });
  }

  protected override closeVisual(): void { this.view?.destroy(); this.view = null; }
}
