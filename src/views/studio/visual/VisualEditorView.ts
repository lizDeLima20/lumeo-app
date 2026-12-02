import type Konva from "konva";
import type { TranslationKey } from "../../../i18n/I18nManager";
import type { ComicLayoutId } from "../../../studio/domain/ComicProject";
import type { LumeoStudio } from "../../../studio/LumeoStudio";
import { drawElement, FONT_STACKS, type ImageLookup } from "../../../studio/visual/SceneRenderer";
import { snapMove, type PagePlacement, type SnapGuide } from "../../../studio/visual/Snapping";
import { ensureFonts } from "../../../studio/visual/StudioFonts";
import { PAGE_BASE, PAGE_WIDTH, PAINT_SIZE_RANGE, pageHeight, paintElement, type BalloonEl, type BalloonStyle, type FontFamily, type VisualElement, type VisualPage } from "../../../studio/visual/VisualDocument";
import { BackgroundColor } from "../../../studio/visual/BackgroundColor";
import { StudioUi } from "../StudioUi";
import type { VisualEditorModel } from "../../../studio/visual/VisualEditorModel";
import { button, el, imageErrorText, labelled, pickImages, tr } from "../StudioDom";
import { pageFileKind } from "../../../studio/media/StudioPageImporter";
import { PageImportDialog, pickPageFiles } from "../PageImportDialog";

type KonvaModule = typeof Konva;
const TYPE_KEYS: Readonly<Record<VisualElement["type"], TranslationKey>> = {
  text: "studio.visual.text", image: "studio.visual.image", frame: "studio.visual.frame", balloon: "studio.visual.balloon", shape: "studio.visual.shape", paint: "studio.edit.paintLayer",
};
const FONTS: readonly FontFamily[] = ["serif", "sans", "comic", "display", "mono"];
const BALLOONS: readonly BalloonStyle[] = ["speech", "thought", "shout", "caption"];
const TEMPLATES: ReadonlyArray<[ComicLayoutId, TranslationKey]> = [
  ["single", "studio.comic.layout.single"], ["two-rows", "studio.comic.layout.twoRows"], ["three-rows", "studio.comic.layout.threeRows"],
  ["grid", "studio.comic.layout.grid"], ["hero", "studio.comic.layout.hero"],
];
const PLACEMENTS: ReadonlyArray<[PagePlacement, string, TranslationKey]> = [
  ["left", "⇤", "studio.visual.place.left"], ["hcenter", "↔", "studio.visual.place.hcenter"], ["right", "⇥", "studio.visual.place.right"],
  ["top", "⤒", "studio.visual.place.top"], ["vcenter", "↕", "studio.visual.place.vcenter"], ["bottom", "⤓", "studio.visual.place.bottom"],
];
const ZOOM = { min: 0.25, max: 4 } as const;
/** How close (in screen pixels) an edge must come to a guide to snap to it. */
const SNAP_PX = 7;
/** What the pointer does on the page: select and move, paint over with the background ("Apagar"), or paint in a colour. */
type PointerTool = "select" | "erase" | "brush";

/**
 * The visual editor of the Estúdio (Konva, loaded only when it opens): the page on a canvas with
 * handles to move, resize and rotate; double-click (double-tap) a text or balloon to type in place;
 * the inspector, the layers, the pages; undo/redo and keyboard shortcuts; saved a moment after
 * each change. Each element is drawn by drawElement, the same code as the exports.
 *
 * On a computer (the priority): zoom (buttons, Ctrl + wheel, Ctrl +/−/0), snapping to the page and
 * to other elements with guides (Alt: free), alignment to the page, page templates, the balloon's
 * tail dragged by its tip, copy/cut/paste (also between pages and projects), images dropped from the
 * computer or pasted from the clipboard, pages reordered by dragging and Ctrl+S to save now.
 * Desktop/tablet: tools, canvas and inspector side by side; phone: one column, same features.
 */
export class VisualEditorView {
  /** Ctrl+C / Ctrl+X: kept while the app is open, so it can be pasted on another page or project. */
  private static clipboard: VisualElement | null = null;
  private konva!: KonvaModule;
  private stage: Konva.Stage | null = null;
  private layer!: Konva.Layer;
  private transformer!: Konva.Transformer;
  private readonly bitmaps = new Map<string, ImageBitmap>();
  private readonly root = el("section", "visual-editor");
  private readonly canvasBox = el("div", "visual-editor__canvas");
  private readonly inspector = el("aside", "visual-editor__inspector");
  private readonly strip = el("nav", "visual-editor__pages");
  private readonly note = el("p", "studio-panel__note");
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly zoomButton: HTMLButtonElement;
  /** Page units to screen pixels: the size that fits the column, times the zoom. */
  private scale = 1;
  private zoom = 1;
  private editing: HTMLTextAreaElement | null = null;
  private disposeModel: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private draggedPage: number | null = null;
  /** The page (and its height) the canvas was last sized for. */
  private fittedPage = "";
  private fittedHeight = 0;
  private readonly keydown = (event: KeyboardEvent): void => this.shortcut(event);
  /** The Lumeo Web's editor: named tools, "Apagar" and the brush (the Android app keeps its own). */
  private readonly simple = StudioUi.simple;
  private pointerTool: PointerTool = "select";
  private readonly brush = { size: 40, color: "#d62f2f", auto: true, eraseColor: "#ffffff" };
  private stroke: { points: number[]; color: string; size: number; line: Konva.Line } | null = null;
  private readonly toolButtons = new Map<PointerTool, HTMLButtonElement>();
  /** "Mais" closes on a click elsewhere; the listener goes with the editor. */
  private menuOutside: ((event: MouseEvent) => void) | null = null;
  private readonly pasted = (event: ClipboardEvent): void => this.paste(event);

  public constructor(private readonly model: VisualEditorModel, private readonly studio: LumeoStudio, private readonly onChanged: () => void) {
    this.undoButton = this.tool("↶", "studio.visual.undo", () => this.model.undo());
    this.redoButton = this.tool("↷", "studio.visual.redo", () => this.model.redo());
    this.zoomButton = this.tool("100%", "studio.visual.zoomFit", () => this.setZoom(1));
    this.zoomButton.classList.add("visual-editor__zoom");
    this.note.setAttribute("role", "status");
  }

  public render(): HTMLElement {
    this.root.dataset.scope = this.model.scope;
    this.root.tabIndex = -1;
    const tools = el("div", "visual-editor__tools"); tools.setAttribute("role", "toolbar"); tools.setAttribute("aria-label", tr("studio.visual.tools"));
    const zoom = el("div", "visual-editor__zoom-group");
    zoom.append(this.tool("−", "studio.visual.zoomOut", () => this.setZoom(this.zoom / 1.25)), this.zoomButton, this.tool("+", "studio.visual.zoomIn", () => this.setZoom(this.zoom * 1.25)));
    if (this.simple) {
      this.root.classList.add("visual-editor--simple");
      tools.classList.add("visual-editor__tools--simple");
      tools.append(
        this.named("➤", "studio.edit.select", () => this.setTool("select"), "select"),
        this.named("T", "studio.edit.text", () => { this.setTool("select"); this.model.add("text"); }),
        this.named("💬", "studio.edit.balloon", () => { this.setTool("select"); this.model.add("balloon"); }),
        this.named("🖼", "studio.edit.image", () => { this.setTool("select"); void this.addImage(); }),
        this.named("⌫", "studio.edit.erase", () => this.setTool(this.pointerTool === "erase" ? "select" : "erase"), "erase"),
        this.moreTools(), this.undoButton, this.redoButton, zoom);
      this.setTool("select");
    } else tools.append(
      this.tool("T", "studio.visual.addText", () => this.model.add("text")),
      this.tool("🖼", "studio.visual.addImage", () => void this.addImage()),
      this.tool("▭", "studio.visual.addFrame", () => this.model.add("frame")),
      this.tool("💬", "studio.visual.addBalloon", () => this.model.add("balloon")),
      this.tool("◯", "studio.visual.addShape", () => this.model.add("shape")),
      this.undoButton, this.redoButton, ...(this.model.scope === "pages" ? [this.templatePicker()] : []), zoom);
    const stageWrap = el("div", "visual-editor__stage"); stageWrap.append(this.canvasBox, this.note);
    this.root.append(tools, ...(this.model.scope === "pages" ? [this.strip] : []), stageWrap, this.inspector);
    this.canvasBox.append(el("p", "studio-panel__note", tr("studio.visual.loading")));
    this.bindCanvasBox();
    void this.start();
    return this.root;
  }

  public destroy(): void {
    this.disposeModel?.(); this.resizeObserver?.disconnect();
    document.removeEventListener("keydown", this.keydown);
    document.removeEventListener("paste", this.pasted);
    if (this.menuOutside) document.removeEventListener("click", this.menuOutside);
    this.stage?.destroy(); this.stage = null;
    this.bitmaps.forEach(bitmap => bitmap.close()); this.bitmaps.clear();
  }

  private tool(icon: string, label: TranslationKey, run: () => void, params?: Record<string, string | number>): HTMLButtonElement {
    const item = button("visual-editor__tool", icon, run); item.setAttribute("aria-label", tr(label, params)); item.title = tr(label, params); return item;
  }

  /** A tool with its name under the icon (the Lumeo Web): what it does is read, not guessed. */
  private named(icon: string, label: TranslationKey, run: () => void, pointer?: PointerTool): HTMLButtonElement {
    const item = button("visual-editor__tool visual-editor__tool--named", "", run);
    item.append(el("span", "visual-editor__tool-icon", icon), el("span", "visual-editor__tool-label", tr(label)));
    item.title = tr(label);
    if (pointer) { item.dataset.tool = pointer; this.toolButtons.set(pointer, item); }
    return item;
  }

  /** "Mais": the tools used less often (panels, shapes, the colour brush, page templates). */
  private moreTools(): HTMLElement {
    const menu = el("details", "studio-menu visual-editor__more");
    const summary = el("summary", "visual-editor__tool visual-editor__tool--named");
    summary.append(el("span", "visual-editor__tool-icon", "⋯"), el("span", "visual-editor__tool-label", tr("studio.edit.more")));
    const list = el("div", "studio-menu__list"); list.setAttribute("role", "menu");
    const item = (icon: string, label: TranslationKey, run: () => void, pointer?: PointerTool): HTMLButtonElement => {
      const entry = button("studio-menu__item", `${icon}  ${tr(label)}`, () => { menu.open = false; run(); });
      entry.setAttribute("role", "menuitem");
      if (pointer) { entry.dataset.tool = pointer; this.toolButtons.set(pointer, entry); }
      return entry;
    };
    list.append(item("▭", "studio.edit.frame", () => { this.setTool("select"); this.model.add("frame"); }),
      item("◯", "studio.edit.shape", () => { this.setTool("select"); this.model.add("shape"); }),
      item("🖌", "studio.edit.brush", () => this.setTool(this.pointerTool === "brush" ? "select" : "brush"), "brush"));
    if (this.model.scope === "pages") {
      const template = this.templatePicker(); template.addEventListener("change", () => { menu.open = false; });
      list.append(labelled(tr("studio.visual.template"), template, "studio-field visual-editor__menu-field"));
    }
    this.menuOutside = event => { if (menu.open && !menu.contains(event.target as Node)) menu.open = false; };
    document.addEventListener("click", this.menuOutside);
    menu.append(summary, list);
    return menu;
  }

  /** Select, "Apagar" or the brush: the page's elements stand still while painting, and the inspector shows the brush. */
  private setTool(next: PointerTool): void {
    this.endStroke();
    this.pointerTool = next;
    this.root.dataset.tool = next;
    this.toolButtons.forEach((item, tool) => item.setAttribute("aria-pressed", String(tool === next)));
    // Painting with a finger must not scroll the page.
    this.canvasBox.style.touchAction = next === "select" ? "" : "none";
    if (next !== "select" && this.model.selection) this.model.select(null); else this.draw();
  }

  /** The stroke starts: its colour is the background's around the point ("Apagar", automatic) or the brush's. */
  private beginStroke(): void {
    if (this.pointerTool === "select" || !this.stage) return;
    const at = this.stage.getPointerPosition();
    if (!at) return;
    const size = this.brush.size, color = this.pointerTool === "brush" ? this.brush.color : this.brush.auto ? this.sampleColor(at, size) : this.brush.eraseColor;
    const x = at.x / this.scale, y = at.y / this.scale;
    const line = new this.konva.Line({ points: [x, y, x, y], stroke: color, strokeWidth: size, lineCap: "round", lineJoin: "round", listening: false, name: "stroke" });
    this.layer.add(line); this.layer.batchDraw();
    this.stroke = { points: [x, y], color, size, line };
  }

  private extendStroke(): void {
    if (!this.stroke || !this.stage) return;
    const at = this.stage.getPointerPosition();
    if (!at) return;
    const x = at.x / this.scale, y = at.y / this.scale, points = this.stroke.points;
    // A new point only after the pointer moved a little: smooth, and light to save.
    if (Math.hypot(x - points[points.length - 2]!, y - points[points.length - 1]!) < Math.max(1, this.stroke.size / 8)) return;
    points.push(x, y);
    this.stroke.line.points(points.length === 2 ? [...points, ...points] : points);
    this.layer.batchDraw();
  }

  /** The stroke ends: kept in the page as one undo step. */
  private endStroke(): void {
    const stroke = this.stroke;
    if (!stroke) return;
    this.stroke = null;
    stroke.line.destroy();
    const element = paintElement(stroke.points, stroke.color, stroke.size);
    if (element) this.model.addPaint(element); else this.layer.batchDraw();
  }

  /** The colour covering most of the page around the point, as it is drawn now (imported page included). */
  private sampleColor(at: { x: number; y: number }, size: number): string {
    try {
      const canvas = this.layer.getCanvas(), ratio = canvas.getPixelRatio(), context = canvas.getContext()._context;
      const radius = Math.max(6, Math.min(60, size * this.scale * ratio * 0.75));
      const left = Math.max(0, Math.round(at.x * ratio - radius)), top = Math.max(0, Math.round(at.y * ratio - radius));
      const width = Math.max(1, Math.min(canvas.width - left, Math.round(radius * 2))), height = Math.max(1, Math.min(canvas.height - top, Math.round(radius * 2)));
      return BackgroundColor.dominant(context.getImageData(left, top, width, height).data, this.model.page.background);
    } catch { return this.model.page.background; }
  }

  private async start(): Promise<void> {
    this.konva = (await import("konva")).default;
    this.canvasBox.replaceChildren();
    this.stage = new this.konva.Stage({ container: this.canvasBox, width: 10, height: 10 });
    this.layer = new this.konva.Layer(); this.stage.add(this.layer);
    this.transformer = new this.konva.Transformer({ rotateEnabled: true, keepRatio: false, anchorSize: 14, borderStroke: "#5946b2", anchorStroke: "#5946b2", anchorCornerRadius: 3,
      // Shift keeps the proportions from a corner (as in design tools); rotation snaps to 15°.
      rotationSnaps: [0, 45, 90, 135, 180, 225, 270, 315], shiftBehavior: "default",
      boundBoxFunc: (old, next) => (Math.abs(next.width) < 10 || Math.abs(next.height) < 10 ? old : next) });
    this.stage.on("mousedown touchstart", event => { if (this.pointerTool === "select" && (event.target === this.stage || event.target.name() === "page")) this.model.select(null); });
    this.stage.on("pointerdown", () => this.beginStroke());
    this.stage.on("pointermove", () => this.extendStroke());
    this.stage.on("pointerup pointercancel pointerleave", () => this.endStroke());
    this.disposeModel = this.model.onChange(() => { this.draw(); this.onChanged(); });
    this.resizeObserver = new ResizeObserver(() => this.fit()); this.resizeObserver.observe(this.canvasBox);
    document.addEventListener("keydown", this.keydown);
    document.addEventListener("paste", this.pasted);
    await this.loadImages();
    this.fit();
    // The bundled fonts arrive a moment later the first time: draw again with them.
    if (await ensureFonts(this.model.pages.flatMap(page => page.elements))) this.draw();
  }

  /** Only the editor in front reacts to the keyboard and the clipboard (the cover's window over the pages). */
  private active(): boolean {
    if (!this.root.isConnected) return false;
    const dialog = document.querySelector("dialog[open]");
    return !dialog || dialog.contains(this.root);
  }

  // ---- Zoom and the canvas box (drop, wheel). ---------------------------------------------------------

  /** The page fits the space it has (the width of the column, never taller than the window), times the zoom. */
  private fit(): void {
    if (!this.stage) return;
    // On a computer the canvas has the window's height (the editor fills the screen): the page fits it.
    const fills = getComputedStyle(this.canvasBox).getPropertyValue("--fit-height").trim() === "1";
    const width = Math.max(200, this.canvasBox.clientWidth - 16), maxHeight = Math.max(320, fills ? this.canvasBox.clientHeight - 16 : window.innerHeight * 0.78);
    const height = pageHeight(this.model.page);
    this.fittedPage = this.model.page.id;
    this.scale = Math.min(width / PAGE_WIDTH, maxHeight / height) * this.zoom;
    this.stage.size({ width: Math.round(PAGE_WIDTH * this.scale), height: Math.round(height * this.scale) });
    this.stage.scale({ x: this.scale, y: this.scale });
    this.canvasBox.dataset.zoomed = this.zoom > 1 ? "true" : "false";
    this.zoomButton.textContent = `${Math.round(this.zoom * 100)}%`;
    this.zoomButton.setAttribute("aria-label", tr("studio.visual.zoomFit", { percent: Math.round(this.zoom * 100) }));
    this.editing?.blur();
    this.draw();
  }

  private setZoom(value: number): void {
    const next = Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(value * 100) / 100));
    if (next === this.zoom) return;
    this.zoom = next; this.fit();
  }

  private bindCanvasBox(): void {
    // Ctrl (⌘) + wheel, or a trackpad pinch (the browser sends it as Ctrl + wheel): zoom.
    this.canvasBox.addEventListener("wheel", event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      this.setZoom(this.zoom * Math.exp(-event.deltaY * 0.0025));
    }, { passive: false });
    const hasFiles = (event: DragEvent): boolean => [...(event.dataTransfer?.types ?? [])].includes("Files");
    this.canvasBox.addEventListener("dragover", event => {
      if (!hasFiles(event)) return;
      event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      this.canvasBox.classList.add("is-dropping");
    });
    this.canvasBox.addEventListener("dragleave", () => this.canvasBox.classList.remove("is-dropping"));
    this.canvasBox.addEventListener("drop", event => {
      this.canvasBox.classList.remove("is-dropping");
      if (!hasFiles(event)) return;
      event.preventDefault();
      const dropped = [...(event.dataTransfer?.files ?? [])];
      // A PDF or a comic archive dropped on the page: its pages are chosen and brought in as pages.
      if (this.model.scope === "pages" && dropped.some(file => ["pdf", "cbz", "cbr"].includes(pageFileKind(file) ?? ""))) { void this.importFiles(dropped); return; }
      const files = dropped.filter(file => file.type.startsWith("image/"));
      void this.addFiles(files, this.pagePoint(event.clientX, event.clientY));
    });
    // Files dropped on the page strip always come in as pages (pictures included).
    this.strip.addEventListener("dragover", event => {
      if (!hasFiles(event) || this.draggedPage !== null) return;
      event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      this.strip.classList.add("is-dropping");
    });
    this.strip.addEventListener("dragleave", () => this.strip.classList.remove("is-dropping"));
    this.strip.addEventListener("drop", event => {
      this.strip.classList.remove("is-dropping");
      if (!hasFiles(event) || this.draggedPage !== null) return;
      event.preventDefault();
      void this.importFiles([...(event.dataTransfer?.files ?? [])]);
    });
  }

  /**
   * "Importar páginas": PDF (one or many pages), PNG, JPG, WebP, CBZ or CBR. The author chooses the
   * pages; each comes in as a page of its own shape with the art as its base, after the current page
   * (or at the end), in one undo step. Without `files`, the device's picker opens.
   */
  public async importFiles(files?: readonly File[]): Promise<void> {
    if (this.model.scope !== "pages") return;
    const chosen = files ?? await pickPageFiles();
    if (!chosen.length) return;
    this.note.textContent = "";
    const result = await new PageImportDialog(this.studio, id => this.bitmap(id)).open(chosen);
    if (!result || !result.pages.length) { if (result?.failed) this.note.textContent = tr("studio.import.someFailed", { count: result.failed }); return; }
    this.model.insertPages(result.pages, result.place === "end" ? this.model.pages.length : this.model.pageIndex + 1);
    this.note.textContent = result.failed ? tr("studio.import.someFailed", { count: result.failed }) : tr("studio.import.done", { count: result.pages.length });
  }

  /** A point on the screen, in page units (null: outside the page). */
  private pagePoint(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.stage) return null;
    const box = this.stage.content.getBoundingClientRect();
    const x = (clientX - box.left) / this.scale, y = (clientY - box.top) / this.scale;
    return x >= 0 && y >= 0 && x <= PAGE_WIDTH && y <= pageHeight(this.model.page) ? { x, y } : null;
  }

  private async loadImages(): Promise<void> {
    const ids = new Set<string>();
    for (const page of this.model.pages) for (const element of page.elements) if ((element.type === "image" || element.type === "frame") && element.imageId) ids.add(element.imageId);
    for (const id of ids) await this.bitmap(id);
  }

  private async bitmap(id: string): Promise<void> {
    if (this.bitmaps.has(id)) return;
    const image = await this.studio.images.get(id);
    const bitmap = image ? await createImageBitmap(image.blob).catch(() => null) : null;
    if (bitmap) this.bitmaps.set(id, bitmap);
  }

  private readonly lookup: ImageLookup = id => this.bitmaps.get(id) ?? null;

  // ---- Drawing. ------------------------------------------------------------------------------------

  private draw(): void {
    if (!this.stage) return;
    const page = this.model.page;
    // Another page with its own shape (an imported page): the canvas takes that shape first.
    if (this.fittedPage !== page.id && this.fittedHeight !== pageHeight(page)) { this.fit(); return; }
    this.fittedPage = page.id; this.fittedHeight = pageHeight(page);
    this.layer.destroyChildren();
    this.layer.add(new this.konva.Rect({ x: 0, y: 0, width: PAGE_WIDTH, height: pageHeight(page), fill: page.background, name: "page", shadowColor: "rgba(0,0,0,.25)", shadowBlur: 18 }));
    for (const element of page.elements) if (!element.hidden) this.layer.add(this.node(element));
    this.layer.add(this.transformer);
    const selected = this.model.selected;
    const node = selected ? this.layer.findOne(`#${selected.id}`) : null;
    this.transformer.nodes(node && !selected?.locked && this.pointerTool === "select" ? [node] : []);
    if (selected?.type === "balloon" && selected.tail && selected.style !== "caption" && !selected.locked && !selected.hidden) this.layer.add(this.tailHandle(selected));
    this.layer.batchDraw();
    this.undoButton.disabled = !this.model.canUndo; this.redoButton.disabled = !this.model.canRedo;
    this.paintInspector(); this.paintPages();
  }

  /** One element: a Konva shape drawing it with drawElement, centered on its box (rotation around the center). */
  private node(element: VisualElement): Konva.Shape {
    const shape = new this.konva.Shape({ id: element.id, x: element.x + element.w / 2, y: element.y + element.h / 2, width: element.w, height: element.h,
      offsetX: element.w / 2, offsetY: element.h / 2, rotation: element.rotation, draggable: !element.locked && this.pointerTool === "select", listening: this.pointerTool === "select",
      sceneFunc: context => drawElement(context._context, { ...element, x: 0, y: 0, rotation: 0 }, this.lookup),
      hitFunc: (context, current) => { context.beginPath(); context.rect(0, 0, element.w, element.h); context.closePath(); context.fillStrokeShape(current); } });
    shape.on("mousedown touchstart", () => { if (this.model.selection !== element.id) this.model.select(element.id); });
    // While dragging, Konva moves the shape; the edges snap to the page and to the other elements (Alt: free).
    shape.on("dragmove", event => {
      if ((event.evt as MouseEvent).altKey) { this.showGuides([]); return; }
      const others = this.model.page.elements.filter(item => item.id !== element.id && !item.hidden);
      const snapped = snapMove({ x: shape.x() - element.w / 2, y: shape.y() - element.h / 2, w: element.w, h: element.h }, others, { width: PAGE_WIDTH, height: pageHeight(this.model.page) }, SNAP_PX / this.scale);
      shape.position({ x: snapped.x + element.w / 2, y: snapped.y + element.h / 2 });
      this.showGuides(snapped.guides);
    });
    shape.on("dragend", () => { this.showGuides([]); this.model.update(element.id, { x: shape.x() - element.w / 2, y: shape.y() - element.h / 2 }); });
    shape.on("transformend", () => {
      const w = Math.max(10, element.w * shape.scaleX()), h = Math.max(10, element.h * shape.scaleY());
      shape.scale({ x: 1, y: 1 });
      // A stroke resized: its points and its width follow the box.
      const stroke = element.type === "paint" ? (() => { const sx = w / element.w, sy = h / element.h; return { points: element.points.map((value, index) => Math.round(value * (index % 2 === 0 ? sx : sy) * 10) / 10), size: Math.max(PAINT_SIZE_RANGE.min, Math.min(PAINT_SIZE_RANGE.max, element.size * Math.sqrt(sx * sy))) }; })() : {};
      this.model.update(element.id, { x: shape.x() - w / 2, y: shape.y() - h / 2, w, h, rotation: Math.round(shape.rotation() * 10) / 10, ...stroke } as Partial<VisualElement>);
    });
    if (element.type === "text" || element.type === "balloon") shape.on("dblclick dbltap", () => this.editText(element));
    return shape;
  }

  private showGuides(guides: readonly SnapGuide[]): void {
    this.layer.find(".guide").forEach(node => node.destroy());
    for (const guide of guides) {
      const points = guide.orientation === "vertical" ? [guide.at, 0, guide.at, pageHeight(this.model.page)] : [0, guide.at, PAGE_WIDTH, guide.at];
      this.layer.add(new this.konva.Line({ points, stroke: "#e0458a", strokeWidth: 1.5 / this.scale, dash: [8 / this.scale, 6 / this.scale], listening: false, name: "guide" }));
    }
    this.layer.batchDraw();
  }

  /** A point inside an element (its own units, before rotation) on the page, and back. */
  private toPage(element: VisualElement, point: { x: number; y: number }): { x: number; y: number } {
    const angle = element.rotation * Math.PI / 180, dx = point.x - element.w / 2, dy = point.y - element.h / 2;
    return { x: element.x + element.w / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), y: element.y + element.h / 2 + dx * Math.sin(angle) + dy * Math.cos(angle) };
  }

  private toLocal(element: VisualElement, point: { x: number; y: number }): { x: number; y: number } {
    const angle = -element.rotation * Math.PI / 180, dx = point.x - element.x - element.w / 2, dy = point.y - element.y - element.h / 2;
    return { x: element.w / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), y: element.h / 2 + dx * Math.sin(angle) + dy * Math.cos(angle) };
  }

  /** The balloon's tail: its tip is dragged to point at whoever speaks. One undo step per drag. */
  private tailHandle(balloon: BalloonEl): Konva.Circle {
    const tail = balloon.tail ?? { x: 0.3, y: 1.35 };
    const at = this.toPage(balloon, { x: tail.x * balloon.w, y: tail.y * balloon.h });
    const handle = new this.konva.Circle({ x: at.x, y: at.y, radius: 9 / this.scale, fill: "#5946b2", stroke: "#ffffff", strokeWidth: 2.5 / this.scale, draggable: true, name: "tail-handle",
      hitStrokeWidth: 16 / this.scale });
    let original = tail;
    handle.on("mouseenter", () => { this.stage!.container().style.cursor = "grab"; });
    handle.on("mouseleave", () => { this.stage!.container().style.cursor = ""; });
    handle.on("dragstart", () => { original = { ...(balloon.tail ?? tail) }; });
    handle.on("dragmove", () => {
      // Shown live by drawing the balloon again; the model records it once, at the end.
      const local = this.toLocal(balloon, handle.position());
      balloon.tail = { x: local.x / balloon.w, y: local.y / balloon.h }; this.layer.batchDraw();
    });
    handle.on("dragend", () => { const next = balloon.tail ?? tail; balloon.tail = original; this.model.setTail(balloon.id, next); });
    return handle;
  }

  /** Typing in place: a textarea over the element, at the page's scale, in the element's font. */
  private editText(element: VisualElement): void {
    if (element.type !== "text" && element.type !== "balloon") return;
    this.editing?.blur();
    const area = el("textarea", "visual-editor__typing"); area.value = element.text;
    const style = element.type === "text" ? element.style : element.textStyle;
    const content = this.stage?.content, left = content?.offsetLeft ?? 0, top = content?.offsetTop ?? 0;
    Object.assign(area.style, { left: `${left + element.x * this.scale}px`, top: `${top + element.y * this.scale}px`, width: `${element.w * this.scale}px`, height: `${element.h * this.scale}px`,
      fontSize: `${style.size * this.scale}px`, fontFamily: FONT_STACKS[style.font] ?? "", fontWeight: style.bold ? "700" : "400", fontStyle: style.italic ? "italic" : "normal",
      lineHeight: String(style.lineHeight), textAlign: style.align, transform: element.rotation ? `rotate(${element.rotation}deg)` : "" });
    area.setAttribute("aria-label", tr("studio.visual.typeHere"));
    area.addEventListener("input", () => this.model.update(element.id, { text: area.value } as Partial<VisualElement>, "type"));
    area.addEventListener("blur", () => { area.remove(); this.editing = null; });
    area.addEventListener("keydown", event => { if (event.key === "Escape") area.blur(); event.stopPropagation(); });
    this.canvasBox.append(area); this.editing = area; area.focus();
  }

  // ---- Inspector, layers and pages. ----------------------------------------------------------------

  private paintInspector(): void {
    const selected = this.model.selected, page = this.model.page, box = el("div", "visual-editor__props");
    if (this.simple && this.pointerTool !== "select") { this.inspector.replaceChildren(this.brushPanel()); return; }
    const base = page.elements.find(element => element.name === PAGE_BASE && element.type === "image");
    if (this.simple && !selected) {
      // The Lumeo Web: three lines on how to edit, the page's colour, and (an imported page) its picture.
      const color = el("input"); color.type = "color"; color.value = /^#[0-9a-f]{6}$/i.test(page.background) ? page.background : "#ffffff";
      color.addEventListener("input", () => this.model.setBackground(color.value));
      const steps = el("ol", "visual-editor__howto");
      for (const key of ["studio.edit.howTo1", "studio.edit.howTo2", "studio.edit.howTo3"] as const) steps.append(el("li", undefined, tr(key)));
      box.append(el("h3", "visual-editor__title", tr("studio.edit.howTo")), steps);
      if (base) box.append(button("button button--secondary visual-editor__base-open", tr("studio.edit.editPageImage"), () => this.model.select(base.id)));
      box.append(labelled(tr("studio.visual.background"), color));
      const keys = el("details", "visual-editor__shortcuts-box"); keys.append(el("summary", undefined, tr("studio.edit.shortcuts")), el("p", "studio-panel__note visual-editor__shortcuts", tr("studio.visual.shortcuts")));
      box.append(keys);
    } else if (this.simple && selected && selected.name === PAGE_BASE && selected.type === "image") {
      // The imported page's own picture: swapped, taken away, or freed to move; the rest of the page stays.
      const actions = el("div", "visual-editor__base-actions");
      actions.append(button("button button--secondary", tr("studio.edit.replacePageImage"), () => void (async () => { const id = await this.importOne(); if (id) this.model.replaceBase(id); })()),
        button("button button--secondary", tr(selected.locked ? "studio.edit.unlockPageImage" : "studio.edit.lockPageImage"), () => this.model.update(selected.id, { locked: !selected.locked })),
        button("button button--danger", tr("studio.edit.removePageImage"), () => { if (window.confirm(tr("studio.edit.removePageImageConfirm"))) this.model.remove(selected.id); }));
      box.append(el("h3", "visual-editor__title", tr("studio.edit.pageImage")), el("p", "studio-panel__note", tr("studio.edit.pageImageHelp")), actions);
    } else if (!selected) {
      const color = el("input"); color.type = "color"; color.value = /^#[0-9a-f]{6}$/i.test(page.background) ? page.background : "#ffffff";
      color.addEventListener("input", () => this.model.setBackground(color.value));
      box.append(el("h3", "visual-editor__title", tr(this.model.scope === "cover" ? "studio.visual.cover" : "studio.visual.page")), labelled(tr("studio.visual.background"), color),
        el("p", "studio-panel__note", tr("studio.visual.hint")), el("p", "studio-panel__note visual-editor__shortcuts", tr("studio.visual.shortcuts")));
    } else {
      box.append(el("h3", "visual-editor__title", tr(TYPE_KEYS[selected.type])), ...this.properties(selected));
      const place = el("div", "visual-editor__actions visual-editor__place"); place.setAttribute("role", "group"); place.setAttribute("aria-label", tr("studio.visual.place"));
      for (const [placement, icon, label] of PLACEMENTS) place.append(this.tool(icon, label, () => this.model.place(selected.id, placement)));
      const actions = el("div", "visual-editor__actions");
      actions.append(this.tool("⇈", "studio.visual.front", () => this.model.arrange(selected.id, "front")), this.tool("↑", "studio.visual.forward", () => this.model.arrange(selected.id, "forward")),
        this.tool("↓", "studio.visual.backward", () => this.model.arrange(selected.id, "backward")), this.tool("⇊", "studio.visual.back", () => this.model.arrange(selected.id, "back")),
        this.tool("⧉", "studio.visual.duplicate", () => this.model.duplicate(selected.id)), this.tool(selected.locked ? "🔒" : "🔓", selected.locked ? "studio.visual.unlock" : "studio.visual.lock", () => this.model.update(selected.id, { locked: !selected.locked })),
        this.tool("🗑", "studio.visual.delete", () => this.model.remove(selected.id)));
      box.append(labelled(tr("studio.visual.place"), place), actions);
    }
    const layers = el("ol", "visual-editor__layers"); layers.setAttribute("aria-label", tr("studio.visual.layers"));
    [...page.elements].reverse().forEach(element => {
      const kind = element.name === PAGE_BASE ? tr("studio.import.baseLayer") : tr(TYPE_KEYS[element.type]);
      const name = `${kind}${"text" in element && element.text ? ` · ${element.text.slice(0, 24)}` : ""}${element.locked ? " 🔒" : ""}`;
      const item = button("visual-editor__layer", name, () => { if (element.hidden) this.model.toggleHidden(element.id); this.model.select(element.id); });
      if (element.id === selected?.id) item.setAttribute("aria-current", "true");
      if (element.hidden) item.dataset.hidden = "true";
      const eye = this.tool(element.hidden ? "◌" : "👁", element.hidden ? "studio.visual.show" : "studio.visual.hide", () => this.model.toggleHidden(element.id));
      eye.classList.add("visual-editor__eye"); eye.setAttribute("aria-pressed", element.hidden ? "false" : "true");
      const row = el("li", "visual-editor__layer-row"); row.append(item, eye); layers.append(row);
    });
    if (this.simple) {
      // Layers are there when wanted, closed by default.
      const fold = el("details", "visual-editor__layers-box");
      fold.append(el("summary", "visual-editor__title", `${tr("studio.visual.layers")} (${page.elements.length})`), layers);
      this.inspector.replaceChildren(box, fold);
      return;
    }
    this.inspector.replaceChildren(box, el("h3", "visual-editor__title", tr("studio.visual.layers")), layers);
  }

  /** "Apagar" and the brush: what they do, the colour (automatic for "Apagar") and the size; "Concluir" goes back to selecting. */
  private brushPanel(): HTMLElement {
    const erase = this.pointerTool === "erase", box = el("div", "visual-editor__props visual-editor__brush");
    box.append(el("h3", "visual-editor__title", tr(erase ? "studio.edit.erase" : "studio.edit.brush")));
    if (erase) box.append(el("p", "studio-panel__note", tr("studio.edit.eraseHint")));
    const color = el("input"); color.type = "color"; color.value = erase ? this.brush.eraseColor : this.brush.color;
    color.addEventListener("input", () => { if (erase) this.brush.eraseColor = color.value; else this.brush.color = color.value; });
    if (erase) {
      const auto = el("input"); auto.type = "checkbox"; auto.checked = this.brush.auto; color.disabled = this.brush.auto;
      auto.addEventListener("change", () => { this.brush.auto = auto.checked; color.disabled = auto.checked; });
      const toggle = el("label", "studio-check"); toggle.append(auto, el("span", undefined, tr("studio.edit.eraseAuto")));
      box.append(toggle);
    }
    box.append(labelled(tr("studio.edit.eraseColor"), color, "studio-field visual-editor__field"));
    const size = el("input"); size.type = "range"; size.min = String(PAINT_SIZE_RANGE.min * 2); size.max = "200"; size.value = String(this.brush.size);
    const shown = el("span", "visual-editor__size", String(this.brush.size));
    size.addEventListener("input", () => { this.brush.size = Number(size.value); shown.textContent = size.value; });
    const sizeRow = labelled(tr("studio.edit.eraseSize"), size, "studio-field visual-editor__field"); sizeRow.append(shown);
    box.append(sizeRow, button("button button--primary visual-editor__brush-done", tr("studio.edit.eraseDone"), () => this.setTool("select")));
    return box;
  }

  private properties(element: VisualElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    const number = (label: TranslationKey, value: number, apply: (value: number) => void, min = -10000, max = 10000): void => {
      const input = el("input", "input"); input.type = "number"; input.value = String(Math.round(value)); input.min = String(min); input.max = String(max);
      input.addEventListener("change", () => { const parsed = Number(input.value); if (Number.isFinite(parsed)) apply(parsed); });
      out.push(labelled(tr(label), input, "studio-field visual-editor__field"));
    };
    const color = (label: TranslationKey, value: string, apply: (value: string) => void): void => {
      const input = el("input"); input.type = "color"; input.value = /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
      input.addEventListener("input", () => apply(input.value)); out.push(labelled(tr(label), input, "studio-field visual-editor__field"));
    };
    const select = <T extends string>(label: TranslationKey, value: T, options: readonly T[], name: (value: T) => string, apply: (value: T) => void, font = false): void => {
      const input = el("select", "input");
      options.forEach(option => {
        const item = el("option", undefined, name(option)); item.value = option; item.selected = option === value;
        if (font) item.style.fontFamily = FONT_STACKS[option as FontFamily] ?? "";
        input.append(item);
      });
      input.addEventListener("change", () => apply(input.value as T)); out.push(labelled(tr(label), input, "studio-field visual-editor__field"));
    };
    const id = element.id, update = (patch: Partial<VisualElement>, merge?: string): void => this.model.update(id, patch, merge);
    if (element.type === "text" || element.type === "balloon") {
      const text = el("textarea", "input"); text.rows = 3; text.value = element.text;
      text.addEventListener("input", () => update({ text: text.value } as Partial<VisualElement>, "type"));
      out.push(labelled(tr("studio.visual.content"), text));
      const style = element.type === "text" ? element.style : element.textStyle, key = element.type === "text" ? "style" : "textStyle";
      const setStyle = (patch: Partial<typeof style>): void => {
        update({ [key]: { ...style, ...patch } } as Partial<VisualElement>);
        // A font used for the first time arrives a moment later: draw again when it does.
        if (patch.font || patch.bold !== undefined || patch.italic !== undefined) void ensureFonts([this.model.selected ?? element]).then(loaded => { if (loaded) this.draw(); });
      };
      select("studio.visual.font", style.font, FONTS, value => tr(`studio.visual.font.${value}` as TranslationKey), font => setStyle({ font }), true);
      number("studio.visual.size", style.size, size => setStyle({ size: Math.max(8, Math.min(300, size)) }), 8, 300);
      color("studio.visual.color", style.color, value => setStyle({ color: value }));
      select("studio.visual.align", style.align, ["left", "center", "right"] as const, value => tr(`studio.visual.align.${value}` as TranslationKey), align => setStyle({ align }));
      const flags = el("div", "visual-editor__actions");
      const bold = this.tool("B", "studio.visual.bold", () => setStyle({ bold: !style.bold })), italic = this.tool("I", "studio.visual.italic", () => setStyle({ italic: !style.italic }));
      bold.setAttribute("aria-pressed", String(style.bold)); italic.setAttribute("aria-pressed", String(style.italic)); italic.style.fontStyle = "italic";
      flags.append(bold, italic);
      out.push(flags);
    }
    if (element.type === "balloon") {
      select("studio.visual.balloonStyle", element.style, BALLOONS, value => tr(value === "shout" ? "studio.visual.shout" : `studio.comic.balloon.${value}` as TranslationKey), style => update({ style } as Partial<VisualElement>));
      const speaker = el("input", "input"); speaker.value = element.speaker;
      speaker.addEventListener("input", () => update({ speaker: speaker.value } as Partial<VisualElement>, "speaker"));
      out.push(labelled(tr("studio.comic.speaker"), speaker));
    }
    if (element.type === "frame" || element.type === "image") {
      const row = el("div", "visual-editor__actions");
      row.append(button("button button--secondary", tr(element.imageId ? "studio.visual.replaceImage" : "studio.comic.addImage"), () => void this.pickInto(element.id)));
      if (element.type === "frame" && element.imageId) row.append(button("link-button", tr("studio.comic.removeImage"), () => update({ imageId: null } as Partial<VisualElement>)));
      out.push(row);
      select("studio.visual.fit", element.fit, ["cover", "contain"] as const, value => tr(value === "cover" ? "studio.comic.fitCover" : "studio.comic.fitContain"), fit => update({ fit } as Partial<VisualElement>));
    }
    if (element.type === "frame") { color("studio.visual.border", element.stroke, stroke => update({ stroke } as Partial<VisualElement>)); number("studio.visual.borderWidth", element.strokeWidth, value => update({ strokeWidth: Math.max(0, Math.min(40, value)) } as Partial<VisualElement>), 0, 40); }
    if (element.type === "paint") {
      color("studio.edit.eraseColor", element.color, value => update({ color: value } as Partial<VisualElement>, "paint-color"));
      number("studio.edit.eraseSize", element.size, value => update({ size: Math.max(PAINT_SIZE_RANGE.min, Math.min(PAINT_SIZE_RANGE.max, value)) } as Partial<VisualElement>), PAINT_SIZE_RANGE.min, PAINT_SIZE_RANGE.max);
    }
    if (element.type === "shape") {
      select("studio.visual.shapeKind", element.shape, ["rect", "ellipse", "line"] as const, value => tr(`studio.visual.shape.${value}` as TranslationKey), shape => update({ shape } as Partial<VisualElement>));
      color("studio.visual.fill", element.fill, fill => update({ fill } as Partial<VisualElement>));
      color("studio.visual.border", element.stroke, stroke => update({ stroke } as Partial<VisualElement>));
    }
    number("studio.visual.rotation", element.rotation, rotation => update({ rotation: ((rotation % 360) + 360) % 360 }), 0, 360);
    const opacity = el("input"); opacity.type = "range"; opacity.min = "5"; opacity.max = "100"; opacity.value = String(Math.round(element.opacity * 100));
    opacity.addEventListener("input", () => update({ opacity: Number(opacity.value) / 100 }, "opacity"));
    out.push(labelled(tr("studio.visual.opacity"), opacity));
    return out;
  }

  private paintPages(): void {
    if (this.model.scope !== "pages") return;
    const thumbs = this.model.pages.map((page, index) => {
      const item = button("visual-editor__thumb", "", () => this.model.goTo(index));
      item.setAttribute("aria-label", tr("studio.comic.page", { current: index + 1, total: this.model.pages.length }));
      if (index === this.model.pageIndex) item.setAttribute("aria-current", "page");
      // Pages are reordered by dragging them in the strip (the arrows ‹ › do the same).
      item.draggable = true;
      item.addEventListener("dragstart", event => { this.draggedPage = index; event.dataTransfer?.setData("text/plain", String(index)); item.classList.add("is-dragging"); });
      item.addEventListener("dragend", () => { this.draggedPage = null; item.classList.remove("is-dragging"); });
      item.addEventListener("dragover", event => { if (this.draggedPage !== null) { event.preventDefault(); item.classList.add("is-drop-target"); } });
      item.addEventListener("dragleave", () => item.classList.remove("is-drop-target"));
      item.addEventListener("drop", event => { event.preventDefault(); item.classList.remove("is-drop-target"); if (this.draggedPage !== null) this.model.movePageTo(this.draggedPage, index); this.draggedPage = null; });
      item.append(this.thumbnail(page), el("span", undefined, String(index + 1)));
      return item;
    });
    const actions = el("div", "visual-editor__page-actions");
    actions.append(this.tool("+", "studio.visual.addPage", () => this.model.addPage()), this.tool("⧉", "studio.visual.duplicatePage", () => this.model.addPage(true)),
      this.tool("‹", "studio.comic.moveEarlier", () => this.model.movePage(-1)), this.tool("›", "studio.comic.moveLater", () => this.model.movePage(1)),
      this.tool("🗑", "studio.comic.removePage", () => { if (window.confirm(tr("studio.comic.removePageConfirm"))) this.model.removePage(); }),
      this.tool("⤓", "studio.comic.importPages", () => void this.importPages()));
    this.strip.replaceChildren(...thumbs, actions);
  }

  /** "Adicionar quadros…": a page template's frames added to the current page (then it goes back to the prompt). */
  private templatePicker(): HTMLSelectElement {
    const template = el("select", "input visual-editor__template");
    template.setAttribute("aria-label", tr("studio.visual.template")); template.title = tr("studio.visual.template");
    const first = el("option", undefined, tr("studio.visual.templatePick")); first.value = ""; template.append(first);
    for (const [layout, label] of TEMPLATES) { const option = el("option", undefined, tr(label)); option.value = layout; template.append(option); }
    template.addEventListener("change", () => { if (template.value) this.model.applyTemplate(template.value as ComicLayoutId); template.value = ""; });
    return template;
  }

  private thumbnail(page: VisualPage): HTMLCanvasElement {
    const canvas = el("canvas", "visual-editor__thumb-canvas"), ratio = 72 / PAGE_WIDTH;
    const height = pageHeight(page);
    canvas.width = 72; canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext("2d");
    if (ctx) { ctx.scale(ratio, ratio); ctx.fillStyle = page.background; ctx.fillRect(0, 0, PAGE_WIDTH, height); for (const element of page.elements) drawElement(ctx, element, this.lookup); }
    return canvas;
  }

  // ---- Images. ---------------------------------------------------------------------------------------

  private async importOne(): Promise<string | null> {
    this.note.textContent = "";
    const [file] = await pickImages(false);
    if (!file) return null;
    try { const id = await this.studio.importer.import(file); await this.bitmap(id); return id; }
    catch (error) { this.note.textContent = imageErrorText(error); return null; }
  }

  private async addImage(): Promise<void> { const id = await this.importOne(); if (id) this.model.add("image", id); }

  private async pickInto(elementId: string): Promise<void> { const id = await this.importOne(); if (id) this.model.update(elementId, { imageId: id } as Partial<VisualElement>); }

  /**
   * Images dropped from the computer or pasted from the clipboard. Dropped on an empty frame (or with
   * a frame selected, when pasted), the first one fills it; the others become images on the page.
   */
  private async addFiles(files: readonly File[], at: { x: number; y: number } | null): Promise<void> {
    this.note.textContent = "";
    const frames = this.model.page.elements.filter(item => item.type === "frame" && !item.hidden && !item.locked);
    let target = at ? [...frames].reverse().find(item => at.x >= item.x && at.x <= item.x + item.w && at.y >= item.y && at.y <= item.y + item.h) ?? null
      : this.model.selected?.type === "frame" ? this.model.selected : null;
    for (const file of files) {
      try {
        const id = await this.studio.importer.import(file); await this.bitmap(id);
        if (target) { this.model.update(target.id, { imageId: id } as Partial<VisualElement>); this.model.select(target.id); target = null; }
        else this.model.add("image", id, at ?? undefined);
      } catch (error) { this.note.textContent = imageErrorText(error); }
    }
  }

  /** Pages drawn whole elsewhere (pictures, a PDF, a comic archive): the page import. */
  private async importPages(): Promise<void> { await this.importFiles(); }

  // ---- Keyboard and clipboard. -------------------------------------------------------------------------

  private static typing(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    return Boolean(element && (element.tagName === "INPUT" || element.tagName === "TEXTAREA" || element.tagName === "SELECT" || element.isContentEditable));
  }

  /** Ctrl+V: images from the clipboard first (a screenshot, a picture copied in another app), else the copied element. */
  private paste(event: ClipboardEvent): void {
    if (!this.active() || VisualEditorView.typing(event.target)) return;
    const files = [...(event.clipboardData?.files ?? [])].filter(file => file.type.startsWith("image/"));
    if (files.length) { event.preventDefault(); void this.addFiles(files, null); return; }
    if (VisualEditorView.clipboard) { event.preventDefault(); this.model.paste(VisualEditorView.clipboard); }
  }

  private shortcut(event: KeyboardEvent): void {
    if (!this.active() || VisualEditorView.typing(event.target)) return;
    const mod = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
    if (mod && key === "s") { event.preventDefault(); window.dispatchEvent(new CustomEvent("lumeo:studio-save")); return; }
    if (mod && (key === "=" || key === "+")) { event.preventDefault(); this.setZoom(this.zoom * 1.25); return; }
    if (mod && key === "-") { event.preventDefault(); this.setZoom(this.zoom / 1.25); return; }
    if (mod && key === "0") { event.preventDefault(); this.setZoom(1); return; }
    if (mod && key === "z") { event.preventDefault(); if (event.shiftKey) this.model.redo(); else this.model.undo(); return; }
    if (mod && key === "y") { event.preventDefault(); this.model.redo(); return; }
    if (mod && key === "d") { event.preventDefault(); this.model.duplicate(); return; }
    const selected = this.model.selected;
    if (mod && (key === "c" || key === "x") && selected) {
      event.preventDefault();
      VisualEditorView.clipboard = JSON.parse(JSON.stringify(selected)) as VisualElement;
      if (key === "x") this.model.remove(selected.id);
      return;
    }
    if (key === "escape" && this.pointerTool !== "select") { this.setTool("select"); return; }
    if (!this.model.selection) return;
    if (key === "delete" || key === "backspace") { event.preventDefault(); this.model.remove(); return; }
    if (key === "escape") { this.model.select(null); return; }
    if (key === "enter" && selected && (selected.type === "text" || selected.type === "balloon")) { event.preventDefault(); this.editText(selected); return; }
    const step = event.shiftKey ? 20 : 2;
    const moves: Record<string, [number, number]> = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
    const move = moves[key];
    if (move) { event.preventDefault(); this.model.nudge(move[0], move[1]); }
  }
}
