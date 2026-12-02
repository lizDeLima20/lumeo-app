import { studioId } from "../domain/StudioProject";
import type { ComicLayoutId } from "../domain/ComicProject";
import { placeOnPage, type PagePlacement } from "./Snapping";
import { blankPage, createElement, pageHeight, pageSize, PAGE_BASE, PAGE_WIDTH, templateFrames, type ElementType, type PaintEl, type VisualDocument, type VisualElement, type VisualPage } from "./VisualDocument";

/** Which pages the editor works on: the cover only, or the cover and the comic pages. */
export type EditorScope = "cover" | "pages";

/**
 * The editor's state and every change it can make, with undo/redo: no DOM, no Konva, so it is
 * tested on its own. The Konva view (VisualEditorView) draws it and calls these methods.
 *
 * History: a snapshot of the document per change (capped), so undo restores exactly what was.
 * Typing or dragging calls `change(..., { merge })` to keep one step per gesture, not per pixel.
 */
export class VisualEditorModel {
  public static readonly HISTORY = 200;
  private past: string[] = [];
  private future: string[] = [];
  private mergeKey: string | null = null;
  private readonly listeners = new Set<() => void>();
  public pageIndex = 0;
  public selection: string | null = null;

  public constructor(public document: VisualDocument, public readonly scope: EditorScope) {}

  public onChange(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit(): void { this.listeners.forEach(listener => listener()); }

  /** The pages this editor shows: the cover alone, or the comic pages (the cover is edited apart). */
  public get pages(): VisualPage[] { return this.scope === "cover" ? [this.document.cover] : this.document.pages; }
  public get page(): VisualPage { if (this.scope === "pages" && this.document.pages.length === 0) this.document.pages.push(blankPage()); return this.pages[Math.min(this.pageIndex, this.pages.length - 1)]!; }
  public get selected(): VisualElement | null { return this.page.elements.find(element => element.id === this.selection) ?? null; }
  public get canUndo(): boolean { return this.past.length > 0; }
  public get canRedo(): boolean { return this.future.length > 0; }

  /** Every change goes through here: a snapshot for undo, then the change, then the views redraw. */
  private change(work: () => void, options: { merge?: string } = {}): void {
    if (!options.merge || options.merge !== this.mergeKey) {
      this.past.push(JSON.stringify(this.document));
      if (this.past.length > VisualEditorModel.HISTORY) this.past.shift();
    }
    this.mergeKey = options.merge ?? null;
    this.future = [];
    work();
    this.document.revision++;
    this.emit();
  }

  public undo(): void {
    const previous = this.past.pop();
    if (!previous) return;
    this.future.push(JSON.stringify(this.document));
    this.document = JSON.parse(previous) as VisualDocument; this.mergeKey = null; this.clamp(); this.emit();
  }

  public redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(JSON.stringify(this.document));
    this.document = JSON.parse(next) as VisualDocument; this.mergeKey = null; this.clamp(); this.emit();
  }

  private clamp(): void {
    this.pageIndex = Math.max(0, Math.min(this.pageIndex, this.pages.length - 1));
    if (!this.page.elements.some(element => element.id === this.selection)) this.selection = null;
  }

  public select(id: string | null): void { this.selection = id; this.mergeKey = null; this.emit(); }

  public goTo(index: number): void { this.pageIndex = Math.max(0, Math.min(index, this.pages.length - 1)); this.selection = null; this.mergeKey = null; this.emit(); }

  // ---- Elements. --------------------------------------------------------------------------------

  /** `at`: where its center goes (a drop point); the page's center by default. */
  public add(type: ElementType, imageId: string | null = null, at?: { x: number; y: number }): VisualElement {
    const element = createElement(type, at ?? { x: PAGE_WIDTH / 2, y: pageHeight(this.page) / 2 }, imageId);
    this.change(() => { this.page.elements.push(element); this.selection = element.id; });
    return element;
  }

  /** A change to one element; `merge` keeps a drag or a typing burst as one undo step. */
  public update(id: string, patch: Partial<VisualElement>, merge?: string): void {
    const element = this.page.elements.find(item => item.id === id);
    if (!element || (element.locked && !("locked" in patch))) return;
    this.change(() => { Object.assign(element, VisualEditorModel.clean(patch)); }, merge ? { merge: `${merge}:${id}` } : {});
  }

  private static clean(patch: Partial<VisualElement>): Partial<VisualElement> {
    const value = { ...patch } as Record<string, unknown>;
    for (const key of ["x", "y", "w", "h", "rotation"]) if (typeof value[key] === "number") value[key] = Math.round((value[key] as number) * 100) / 100;
    if (typeof value.w === "number") value.w = Math.max(10, value.w as number);
    if (typeof value.h === "number") value.h = Math.max(10, value.h as number);
    if (typeof value.opacity === "number") value.opacity = Math.max(0.05, Math.min(1, value.opacity as number));
    return value as Partial<VisualElement>;
  }

  /** A brush stroke ("Apagar" or the brush) added on top of the page, as one undo step; not selected, so the next stroke can follow. */
  public addPaint(element: PaintEl): void {
    this.change(() => { this.page.elements.push(element); this.selection = null; });
  }

  /**
   * The imported page's own picture (the locked base): swapped for another picture, kept in its
   * place and shape, or taken away (the page keeps its texts, balloons and strokes).
   */
  public replaceBase(imageId: string): void {
    const base = this.page.elements.find(item => item.name === PAGE_BASE && item.type === "image");
    if (!base || base.type !== "image") return;
    this.change(() => { base.imageId = imageId; });
  }

  public remove(id: string | null = this.selection): void {
    if (!id) return;
    this.change(() => { this.page.elements = this.page.elements.filter(item => item.id !== id); if (this.selection === id) this.selection = null; });
  }

  public duplicate(id: string | null = this.selection): void {
    const source = this.page.elements.find(item => item.id === id);
    if (!source) return;
    const copy = { ...JSON.parse(JSON.stringify(source)) as VisualElement, id: studioId(), x: source.x + 30, y: source.y + 30 };
    this.change(() => { this.page.elements.push(copy); this.selection = copy.id; });
  }

  /** Layers: the list order is the drawing order (last on top). */
  public arrange(id: string | null, move: "front" | "forward" | "backward" | "back"): void {
    const list = this.page.elements, index = list.findIndex(item => item.id === id);
    if (index < 0) return;
    const target = move === "front" ? list.length - 1 : move === "back" ? 0 : move === "forward" ? Math.min(list.length - 1, index + 1) : Math.max(0, index - 1);
    if (target === index) return;
    this.change(() => { const [item] = list.splice(index, 1); list.splice(target, 0, item!); });
  }

  /** A copied element (Ctrl+C on this or another page) placed here with a new id, a little offset. */
  public paste(source: VisualElement): VisualElement {
    const copy = { ...JSON.parse(JSON.stringify(source)) as VisualElement, id: studioId(), locked: false };
    if (this.page.elements.some(item => item.x === copy.x && item.y === copy.y)) { copy.x += 30; copy.y += 30; }
    this.change(() => { this.page.elements.push(copy); this.selection = copy.id; });
    return copy;
  }

  /** Against the page's edges or center. */
  public place(id: string | null, placement: PagePlacement): void {
    const element = this.page.elements.find(item => item.id === id);
    if (element) this.update(element.id, placeOnPage(element, pageSize(this.page), placement));
  }

  /** A balloon's tail tip, in fractions of its box (outside the box is allowed: it points at the speaker). */
  public setTail(id: string, tail: { x: number; y: number }): void {
    const clamp = (value: number): number => Math.round(Math.max(-2, Math.min(3, value)) * 1000) / 1000;
    this.update(id, { tail: { x: clamp(tail.x), y: clamp(tail.y) } } as Partial<VisualElement>);
  }

  /** Shown or hidden: a hidden layer is not drawn nor exported, and cannot be selected on the page. */
  public toggleHidden(id: string): void {
    const element = this.page.elements.find(item => item.id === id);
    if (!element) return;
    this.change(() => { element.hidden = !element.hidden; if (element.hidden && this.selection === id) this.selection = null; });
  }

  /** A page template: its frames added to this page, ready for the art. */
  public applyTemplate(layout: ComicLayoutId): void {
    const frames = templateFrames(layout);
    this.change(() => { this.page.elements.push(...frames); this.selection = null; });
  }

  /** Arrow keys: a small step (Shift: a bigger one). */
  public nudge(dx: number, dy: number): void {
    const element = this.selected;
    if (element) this.update(element.id, { x: element.x + dx, y: element.y + dy }, "nudge");
  }

  // ---- Pages (comic). -----------------------------------------------------------------------------

  public addPage(duplicate = false): void {
    if (this.scope !== "pages") return;
    const page = duplicate ? { ...JSON.parse(JSON.stringify(this.page)) as VisualPage, id: studioId() } : blankPage();
    if (duplicate) page.elements = page.elements.map(element => ({ ...element, id: studioId() }));
    this.change(() => { this.document.pages.splice(this.pageIndex + 1, 0, page); this.pageIndex++; this.selection = null; });
  }

  public removePage(): void {
    if (this.scope !== "pages") return;
    this.change(() => {
      this.document.pages.splice(this.pageIndex, 1);
      if (this.document.pages.length === 0) this.document.pages.push(blankPage());
      this.pageIndex = Math.min(this.pageIndex, this.document.pages.length - 1); this.selection = null;
    });
  }

  public movePage(offset: -1 | 1): void {
    if (this.scope !== "pages") return;
    const from = this.pageIndex, to = from + offset;
    if (to < 0 || to >= this.document.pages.length) return;
    this.change(() => { const [page] = this.document.pages.splice(from, 1); this.document.pages.splice(to, 0, page!); this.pageIndex = to; });
  }

  /**
   * Pages brought in from outside (PDF, images, CBZ/CBR), in their order, after the current page (or
   * at `at`): one undo step for the whole batch. An empty first page left by a new comic is replaced.
   */
  public insertPages(pages: readonly VisualPage[], at = this.pageIndex + 1): void {
    if (this.scope !== "pages" || pages.length === 0) return;
    this.change(() => {
      const list = this.document.pages;
      const replaceBlank = list.length === 1 && list[0]!.elements.length === 0;
      if (replaceBlank) list.splice(0, 1);
      const index = replaceBlank ? 0 : Math.max(0, Math.min(at, list.length));
      list.splice(index, 0, ...pages);
      this.pageIndex = index; this.selection = null;
    });
  }

  /** A page dragged to another place in the strip. */
  public movePageTo(from: number, to: number): void {
    const pages = this.document.pages;
    if (this.scope !== "pages" || from === to || from < 0 || to < 0 || from >= pages.length || to >= pages.length) return;
    this.change(() => { const [page] = pages.splice(from, 1); pages.splice(to, 0, page!); this.pageIndex = to; this.selection = null; });
  }

  public setBackground(color: string): void { this.change(() => { this.page.background = color; }, { merge: `background:${this.page.id}` }); }
}
