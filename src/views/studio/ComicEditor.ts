import type { ComicProject } from "../../studio/domain/ComicProject";
import type { LumeoStudio } from "../../studio/LumeoStudio";
import { VisualEditorModel } from "../../studio/visual/VisualEditorModel";
import { StudioEditor } from "./StudioEditor";
import { button, el, tr } from "./StudioDom";
import { VisualEditorView } from "./visual/VisualEditorView";
import { StudioUi } from "./StudioUi";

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

  /** "Importar páginas": PDF, PNG, JPG, WebP, CBZ or CBR, the pages chosen one by one. */
  protected override barActions(): HTMLElement[] {
    if (StudioUi.simple) {
      // The Lumeo Web: the files come from the device or a Google Drive link, then the pages are chosen.
      const item = button("button button--secondary studio-editor__import", tr("studio.edit.import"), () => void (async () => {
        const { ImportSourceDialog } = await import("./ImportSourceDialog");
        const files = await new ImportSourceDialog("comic").open();
        if (files.length) await this.view?.importFiles(files);
      })());
      item.title = tr("studio.edit.importHint");
      return [item];
    }
    const item = button("button button--secondary studio-editor__import", tr("studio.import.open"), () => void this.view?.importFiles());
    item.title = tr("studio.import.hint");
    return [item];
  }

  /** A comic opens in Lumeo's own comic reader. */
  protected override previewable(): boolean { return true; }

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
