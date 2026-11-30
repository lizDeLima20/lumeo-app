import type Konva from "konva";
import type { TranslationKey } from "../../../i18n/I18nManager";
import type { LumeoStudio } from "../../../studio/LumeoStudio";
import { drawElement, type ImageLookup } from "../../../studio/visual/SceneRenderer";
import { PAGE_HEIGHT, PAGE_WIDTH, type BalloonStyle, type FontFamily, type VisualElement, type VisualPage } from "../../../studio/visual/VisualDocument";
import type { VisualEditorModel } from "../../../studio/visual/VisualEditorModel";
import { button, el, imageErrorText, labelled, pickImages, tr } from "../StudioDom";

type KonvaModule = typeof Konva;
const TYPE_KEYS: Readonly<Record<VisualElement["type"], TranslationKey>> = {
  text: "studio.visual.text", image: "studio.visual.image", frame: "studio.visual.frame", balloon: "studio.visual.balloon", shape: "studio.visual.shape",
};
const FONTS: readonly FontFamily[] = ["serif", "sans", "comic", "mono"];
const BALLOONS: readonly BalloonStyle[] = ["speech", "thought", "shout", "caption"];

/**
 * The visual editor of the Estúdio (Konva, loaded only when it opens): the page on a canvas with
 * handles to move, resize and rotate; double-click (double-tap) a text or balloon to type in place;
 * the inspector, the layers, the pages; undo/redo and keyboard shortcuts; saved a moment after
 * each change. Each element is drawn by drawElement, the same code as the exports.
 * Desktop/tablet: tools, canvas and inspector side by side; phone: one column.
 */
export class VisualEditorView {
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
  private scale = 1;
  private editing: HTMLTextAreaElement | null = null;
  private disposeModel: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly keydown = (event: KeyboardEvent): void => this.shortcut(event);

  public constructor(private readonly model: VisualEditorModel, private readonly studio: LumeoStudio, private readonly onChanged: () => void) {
    this.undoButton = this.tool("↶", "studio.visual.undo", () => this.model.undo());
    this.redoButton = this.tool("↷", "studio.visual.redo", () => this.model.redo());
    this.note.setAttribute("role", "status");
  }

  public render(): HTMLElement {
    this.root.dataset.scope = this.model.scope;
    this.root.tabIndex = -1;
    const tools = el("div", "visual-editor__tools"); tools.setAttribute("role", "toolbar"); tools.setAttribute("aria-label", tr("studio.visual.tools"));
    tools.append(
      this.tool("T", "studio.visual.addText", () => this.model.add("text")),
      this.tool("🖼", "studio.visual.addImage", () => void this.addImage()),
      this.tool("▭", "studio.visual.addFrame", () => this.model.add("frame")),
      this.tool("💬", "studio.visual.addBalloon", () => this.model.add("balloon")),
      this.tool("◯", "studio.visual.addShape", () => this.model.add("shape")),
      this.undoButton, this.redoButton);
    const stageWrap = el("div", "visual-editor__stage"); stageWrap.append(this.canvasBox, this.note);
    this.root.append(tools, ...(this.model.scope === "pages" ? [this.strip] : []), stageWrap, this.inspector);
    this.canvasBox.append(el("p", "studio-panel__note", tr("studio.visual.loading")));
    void this.start();
    return this.root;
  }

  public destroy(): void {
    this.disposeModel?.(); this.resizeObserver?.disconnect();
    document.removeEventListener("keydown", this.keydown);
    this.stage?.destroy(); this.stage = null;
    this.bitmaps.forEach(bitmap => bitmap.close()); this.bitmaps.clear();
  }

  private tool(icon: string, label: TranslationKey, run: () => void): HTMLButtonElement {
    const item = button("visual-editor__tool", icon, run); item.setAttribute("aria-label", tr(label)); item.title = tr(label); return item;
  }

  private async start(): Promise<void> {
    this.konva = (await import("konva")).default;
    this.canvasBox.replaceChildren();
    this.stage = new this.konva.Stage({ container: this.canvasBox, width: 10, height: 10 });
    this.layer = new this.konva.Layer(); this.stage.add(this.layer);
    this.transformer = new this.konva.Transformer({ rotateEnabled: true, keepRatio: false, anchorSize: 14, borderStroke: "#5946b2", anchorStroke: "#5946b2", anchorCornerRadius: 3,
      boundBoxFunc: (old, next) => (Math.abs(next.width) < 10 || Math.abs(next.height) < 10 ? old : next) });
    this.stage.on("mousedown touchstart", event => { if (event.target === this.stage || event.target.name() === "page") this.model.select(null); });
    this.disposeModel = this.model.onChange(() => { this.draw(); this.onChanged(); });
    this.resizeObserver = new ResizeObserver(() => this.fit()); this.resizeObserver.observe(this.canvasBox);
    document.addEventListener("keydown", this.keydown);
    await this.loadImages();
    this.fit();
  }

  /** The page fits the space it has: the width of the column, never taller than the window. */
  private fit(): void {
    if (!this.stage) return;
    const width = Math.max(200, this.canvasBox.clientWidth), maxHeight = Math.max(320, window.innerHeight * 0.78);
    this.scale = Math.min(width / PAGE_WIDTH, maxHeight / PAGE_HEIGHT);
    this.stage.size({ width: Math.round(PAGE_WIDTH * this.scale), height: Math.round(PAGE_HEIGHT * this.scale) });
    this.stage.scale({ x: this.scale, y: this.scale });
    this.draw();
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
    this.layer.destroyChildren();
    this.layer.add(new this.konva.Rect({ x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT, fill: page.background, name: "page", shadowColor: "rgba(0,0,0,.25)", shadowBlur: 18 }));
    for (const element of page.elements) this.layer.add(this.node(element));
    this.layer.add(this.transformer);
    const selected = this.model.selection ? this.layer.findOne(`#${this.model.selection}`) : null;
    this.transformer.nodes(selected && !this.model.selected?.locked ? [selected] : []);
    this.layer.batchDraw();
    this.undoButton.disabled = !this.model.canUndo; this.redoButton.disabled = !this.model.canRedo;
    this.paintInspector(); this.paintPages();
  }

  /** One element: a Konva shape drawing it with drawElement, centered on its box (rotation around the center). */
  private node(element: VisualElement): Konva.Shape {
    const shape = new this.konva.Shape({ id: element.id, x: element.x + element.w / 2, y: element.y + element.h / 2, width: element.w, height: element.h,
      offsetX: element.w / 2, offsetY: element.h / 2, rotation: element.rotation, draggable: !element.locked,
      sceneFunc: context => drawElement(context._context, { ...element, x: 0, y: 0, rotation: 0 }, this.lookup),
      hitFunc: (context, current) => { context.beginPath(); context.rect(0, 0, element.w, element.h); context.closePath(); context.fillStrokeShape(current); } });
    shape.on("mousedown touchstart", () => { if (this.model.selection !== element.id) this.model.select(element.id); });
    shape.on("dragmove", () => this.model.update(element.id, { x: shape.x() - element.w / 2, y: shape.y() - element.h / 2 }, "drag"));
    shape.on("transformend", () => {
      const w = Math.max(10, element.w * shape.scaleX()), h = Math.max(10, element.h * shape.scaleY());
      shape.scale({ x: 1, y: 1 });
      this.model.update(element.id, { x: shape.x() - w / 2, y: shape.y() - h / 2, w, h, rotation: Math.round(shape.rotation() * 10) / 10 });
    });
    if (element.type === "text" || element.type === "balloon") shape.on("dblclick dbltap", () => this.editText(element));
    return shape;
  }

  /** Typing in place: a textarea over the element, at the page's scale. */
  private editText(element: VisualElement): void {
    if (element.type !== "text" && element.type !== "balloon") return;
    this.editing?.blur();
    const area = el("textarea", "visual-editor__typing"); area.value = element.text;
    const style = element.type === "text" ? element.style : element.textStyle;
    Object.assign(area.style, { left: `${element.x * this.scale}px`, top: `${element.y * this.scale}px`, width: `${element.w * this.scale}px`, height: `${element.h * this.scale}px`,
      fontSize: `${style.size * this.scale}px`, textAlign: style.align });
    area.setAttribute("aria-label", tr("studio.visual.typeHere"));
    area.addEventListener("input", () => this.model.update(element.id, { text: area.value } as Partial<VisualElement>, "type"));
    area.addEventListener("blur", () => { area.remove(); this.editing = null; });
    area.addEventListener("keydown", event => { if (event.key === "Escape") area.blur(); event.stopPropagation(); });
    this.canvasBox.append(area); this.editing = area; area.focus();
  }

  // ---- Inspector, layers and pages. ----------------------------------------------------------------

  private paintInspector(): void {
    const selected = this.model.selected, page = this.model.page, box = el("div", "visual-editor__props");
    if (!selected) {
      const color = el("input"); color.type = "color"; color.value = /^#[0-9a-f]{6}$/i.test(page.background) ? page.background : "#ffffff";
      color.addEventListener("input", () => this.model.setBackground(color.value));
      box.append(el("h3", "visual-editor__title", tr(this.model.scope === "cover" ? "studio.visual.cover" : "studio.visual.page")), labelled(tr("studio.visual.background"), color),
        el("p", "studio-panel__note", tr("studio.visual.hint")));
    } else {
      box.append(el("h3", "visual-editor__title", tr(TYPE_KEYS[selected.type])), ...this.properties(selected));
      const actions = el("div", "visual-editor__actions");
      actions.append(this.tool("⇈", "studio.visual.front", () => this.model.arrange(selected.id, "front")), this.tool("↑", "studio.visual.forward", () => this.model.arrange(selected.id, "forward")),
        this.tool("↓", "studio.visual.backward", () => this.model.arrange(selected.id, "backward")), this.tool("⇊", "studio.visual.back", () => this.model.arrange(selected.id, "back")),
        this.tool("⧉", "studio.visual.duplicate", () => this.model.duplicate(selected.id)), this.tool(selected.locked ? "🔒" : "🔓", selected.locked ? "studio.visual.unlock" : "studio.visual.lock", () => this.model.update(selected.id, { locked: !selected.locked })),
        this.tool("🗑", "studio.visual.delete", () => this.model.remove(selected.id)));
      box.append(actions);
    }
    const layers = el("ol", "visual-editor__layers"); layers.setAttribute("aria-label", tr("studio.visual.layers"));
    [...page.elements].reverse().forEach(element => {
      const item = button("visual-editor__layer", `${tr(TYPE_KEYS[element.type])}${"text" in element && element.text ? ` · ${element.text.slice(0, 24)}` : ""}${element.locked ? " 🔒" : ""}`, () => this.model.select(element.id));
      if (element.id === selected?.id) item.setAttribute("aria-current", "true");
      const row = el("li"); row.append(item); layers.append(row);
    });
    this.inspector.replaceChildren(box, el("h3", "visual-editor__title", tr("studio.visual.layers")), layers);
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
    const select = <T extends string>(label: TranslationKey, value: T, options: readonly T[], name: (value: T) => string, apply: (value: T) => void): void => {
      const input = el("select", "input");
      options.forEach(option => { const item = el("option", undefined, name(option)); item.value = option; item.selected = option === value; input.append(item); });
      input.addEventListener("change", () => apply(input.value as T)); out.push(labelled(tr(label), input, "studio-field visual-editor__field"));
    };
    const id = element.id, update = (patch: Partial<VisualElement>, merge?: string): void => this.model.update(id, patch, merge);
    if (element.type === "text" || element.type === "balloon") {
      const text = el("textarea", "input"); text.rows = 3; text.value = element.text;
      text.addEventListener("input", () => update({ text: text.value } as Partial<VisualElement>, "type"));
      out.push(labelled(tr("studio.visual.content"), text));
      const style = element.type === "text" ? element.style : element.textStyle, key = element.type === "text" ? "style" : "textStyle";
      const setStyle = (patch: Partial<typeof style>): void => update({ [key]: { ...style, ...patch } } as Partial<VisualElement>);
      select("studio.visual.font", style.font, FONTS, value => tr(`studio.visual.font.${value}` as TranslationKey), font => setStyle({ font }));
      number("studio.visual.size", style.size, size => setStyle({ size: Math.max(8, Math.min(300, size)) }), 8, 300);
      color("studio.visual.color", style.color, value => setStyle({ color: value }));
      select("studio.visual.align", style.align, ["left", "center", "right"] as const, value => tr(`studio.visual.align.${value}` as TranslationKey), align => setStyle({ align }));
      const flags = el("div", "visual-editor__actions");
      flags.append(this.tool("B", "studio.visual.bold", () => setStyle({ bold: !style.bold })), this.tool("I", "studio.visual.italic", () => setStyle({ italic: !style.italic })));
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

  private thumbnail(page: VisualPage): HTMLCanvasElement {
    const canvas = el("canvas", "visual-editor__thumb-canvas"), ratio = 72 / PAGE_WIDTH;
    canvas.width = 72; canvas.height = Math.round(PAGE_HEIGHT * ratio);
    const ctx = canvas.getContext("2d");
    if (ctx) { ctx.scale(ratio, ratio); ctx.fillStyle = page.background; ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT); for (const element of page.elements) drawElement(ctx, element, this.lookup); }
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

  /** Several images at once, one full page each (pages drawn whole in another app). */
  private async importPages(): Promise<void> {
    this.note.textContent = "";
    for (const file of await pickImages(true)) {
      try {
        const id = await this.studio.importer.import(file); await this.bitmap(id);
        this.model.addPage(); this.model.add("image", id);
        const image = this.model.selected; if (image) this.model.update(image.id, { x: 0, y: 0, w: PAGE_WIDTH, h: PAGE_HEIGHT });
      } catch (error) { this.note.textContent = imageErrorText(error); }
    }
  }

  // ---- Keyboard. ---------------------------------------------------------------------------------------

  private shortcut(event: KeyboardEvent): void {
    if (!this.root.isConnected) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
    const mod = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
    if (mod && key === "z") { event.preventDefault(); if (event.shiftKey) this.model.redo(); else this.model.undo(); return; }
    if (mod && key === "y") { event.preventDefault(); this.model.redo(); return; }
    if (mod && key === "d") { event.preventDefault(); this.model.duplicate(); return; }
    if (!this.model.selection) return;
    if (key === "delete" || key === "backspace") { event.preventDefault(); this.model.remove(); return; }
    if (key === "escape") { this.model.select(null); return; }
    const step = event.shiftKey ? 20 : 2;
    const moves: Record<string, [number, number]> = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
    const move = moves[key];
    if (move) { event.preventDefault(); this.model.nudge(move[0], move[1]); }
  }
}
