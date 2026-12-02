import type { ComicBalloonKind, ComicProject } from "../domain/ComicProject";
import { studioId, type StudioCoverTheme, type StudioProject } from "../domain/StudioProject";
import type { ComicLayoutId } from "../domain/ComicProject";
import { COMIC_PAGE, panelRects } from "../render/PageGeometry";

/**
 * The visual (page-by-page) document of the Estúdio: each page is a scene of positioned elements,
 * as in a design tool. Coordinates are normalized: a page is PAGE_WIDTH units wide, so the same
 * page draws sharp on a phone, a tablet, a desktop and in the exported files.
 * docs/STUDIO_COMMUNITY_SPEC.md §2.2.
 */
export const PAGE_WIDTH = 1000;
/** 2:3, like a printed comic or a paperback (COMIC_PAGE). */
export const PAGE_HEIGHT = Math.round(PAGE_WIDTH * COMIC_PAGE.height / COMIC_PAGE.width);

export interface Base { id: string; x: number; y: number; w: number; h: number; rotation: number; opacity: number; locked?: boolean; name?: string;
  /** A hidden layer stays in the list but is neither drawn nor exported. */
  hidden?: boolean }
/** serif: Literata; comic: Comic Neue; display: Bangers; mono: Courier Prime (all SIL OFL, bundled, offline). */
export type FontFamily = "serif" | "sans" | "comic" | "display" | "mono";
export interface TextStyle { font: FontFamily; size: number; color: string; align: "left" | "center" | "right"; bold: boolean; italic: boolean; lineHeight: number }
export interface TextEl extends Base { type: "text"; text: string; style: TextStyle }
export interface ImageEl extends Base { type: "image"; imageId: string; fit: "cover" | "contain" }
export interface FrameEl extends Base { type: "frame"; imageId: string | null; fit: "cover" | "contain"; stroke: string; strokeWidth: number; fill: string }
export type BalloonStyle = ComicBalloonKind | "shout";
export interface BalloonEl extends Base { type: "balloon"; style: BalloonStyle; text: string; speaker: string; tail: { x: number; y: number } | null; textStyle: TextStyle }
export interface ShapeEl extends Base { type: "shape"; shape: "rect" | "ellipse" | "line"; fill: string; stroke: string; strokeWidth: number }
/**
 * A brush stroke over the page: the "Apagar" tool paints over what should disappear (a word, a
 * stain, a part of an imported page) in the colour around it, and the brush paints in any colour.
 * `points`: x,y pairs in the element's own box (page units); `size`: the brush's width.
 */
export interface PaintEl extends Base { type: "paint"; color: string; size: number; points: number[] }
export type VisualElement = TextEl | ImageEl | FrameEl | BalloonEl | ShapeEl | PaintEl;
export type ElementType = VisualElement["type"];

/** `height`: a page brought in from outside (a PDF page, a scan, a CBZ page) keeps its own shape - same
 *  width (PAGE_WIDTH units), its own height. Absent: the 2:3 page of the Estúdio (PAGE_HEIGHT). */
export interface VisualPage { id: string; background: string; elements: VisualElement[]; height?: number }
export interface VisualDocument {
  schema: 2;
  projectId: string;
  width: number;
  height: number;
  cover: VisualPage;
  /** Comic pages (and, later, illustrated book pages). Empty for a plain text book. */
  pages: VisualPage[];
  revision: number;
}

export const DEFAULT_TEXT: TextStyle = { font: "serif", size: 42, color: "#1d1a16", align: "left", bold: false, italic: false, lineHeight: 1.3 };
const BALLOON_TEXT: TextStyle = { font: "comic", size: 30, color: "#111111", align: "center", bold: true, italic: false, lineHeight: 1.2 };
const COVER_THEMES: Readonly<Record<StudioCoverTheme, [string, string]>> = { night: ["#2f235f", "#f7f3ff"], sunset: ["#6a2c70", "#fff8f0"], forest: ["#1b4332", "#f1faee"], paper: ["#f6efe2", "#2a2118"] };

/** Page coordinates from the old export geometry (1600 x 2400 px) to the normalized page. */
const scale = PAGE_WIDTH / COMIC_PAGE.width;

export function blankPage(background = "#ffffff"): VisualPage { return { id: studioId(), background, elements: [] }; }

/** The page's own height limits, in page units: from a wide 4:1 strip to a tall 1:4 webtoon panel. */
export const PAGE_HEIGHT_RANGE = { min: 250, max: 4000 } as const;

/** A page's height in page units: its own (an imported page) or the Estúdio's 2:3 page. */
export function pageHeight(page: Pick<VisualPage, "height">): number {
  const value = page.height;
  return typeof value === "number" && Number.isFinite(value) && value >= PAGE_HEIGHT_RANGE.min && value <= PAGE_HEIGHT_RANGE.max ? value : PAGE_HEIGHT;
}

/** The page's size in page units. */
export function pageSize(page: Pick<VisualPage, "height">): { width: number; height: number } { return { width: PAGE_WIDTH, height: pageHeight(page) }; }

/** The element that holds an imported page's art: the editable base, under everything else. */
export const PAGE_BASE = "page-base";

/**
 * A page brought in from outside (PDF, PNG, JPG, WebP, CBZ, CBR): its own shape (the image's
 * proportion, within PAGE_HEIGHT_RANGE), the art as a locked image filling the page (the base the
 * author draws balloons and texts over), never cropped.
 */
export function importedPage(imageId: string, size: { width: number; height: number }, background = "#ffffff"): VisualPage {
  const ratio = size.width > 0 && size.height > 0 ? size.height / size.width : PAGE_HEIGHT / PAGE_WIDTH;
  const height = Math.round(Math.min(PAGE_HEIGHT_RANGE.max, Math.max(PAGE_HEIGHT_RANGE.min, PAGE_WIDTH * ratio)));
  return { id: studioId(), background, height, elements: [
    { id: studioId(), type: "image", imageId, fit: "contain", x: 0, y: 0, w: PAGE_WIDTH, h: height, rotation: 0, opacity: 1, locked: true, name: PAGE_BASE },
  ] };
}

/** A new element of a type, centered on the page, with sensible defaults. */
export function createElement(type: ElementType, at: { x: number; y: number } = { x: PAGE_WIDTH / 2, y: PAGE_HEIGHT / 2 }, imageId: string | null = null): VisualElement {
  const base = (w: number, h: number): Base => ({ id: studioId(), x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h, rotation: 0, opacity: 1 });
  switch (type) {
    case "text": return { ...base(600, 140), type, text: "", style: { ...DEFAULT_TEXT } };
    case "image": return { ...base(600, 600), type, imageId: imageId ?? "", fit: "contain" };
    case "frame": return { ...base(700, 450), type, imageId, fit: "cover", stroke: "#111111", strokeWidth: 6, fill: "#f4f2ee" };
    case "balloon": return { ...base(440, 260), type, style: "speech", text: "", speaker: "", tail: { x: 0.3, y: 1.35 }, textStyle: { ...BALLOON_TEXT } };
    case "shape": return { ...base(300, 300), type, shape: "rect", fill: "#e9e4ff", stroke: "#5946b2", strokeWidth: 4 };
    // A stroke is drawn with the pointer ("Apagar", the brush); made here only as a dot.
    case "paint": return paintElement([at.x, at.y], "#ffffff", 40)!;
  }
}

/**
 * The visual document of an existing project, built once from what the Estúdio kept so far
 * (schema 1): comic pages and their layouts become frames with their images and balloons;
 * the cover (theme, image, title and author) becomes an editable cover page. Nothing is lost.
 */
export function migrateProject(project: StudioProject, labels: { untitled: string }): VisualDocument {
  return { schema: 2, projectId: project.id, width: PAGE_WIDTH, height: PAGE_HEIGHT, revision: 0,
    cover: coverPage(project, labels.untitled), pages: project.kind === "comic" ? comicPages(project as ComicProject) : [] };
}

function coverPage(project: StudioProject, untitled: string): VisualPage {
  const [background, ink] = COVER_THEMES[project.cover.theme];
  const page: VisualPage = { id: studioId(), background, elements: [] };
  if (project.cover.imageId) page.elements.push({ id: studioId(), type: "image", imageId: project.cover.imageId, fit: "cover", x: 0, y: 0, w: PAGE_WIDTH, h: PAGE_HEIGHT, rotation: 0, opacity: 1, name: "cover-image" });
  if (project.cover.showTitle) {
    const color = project.cover.imageId ? "#ffffff" : ink;
    page.elements.push({ id: studioId(), type: "text", text: project.title.trim() || untitled, x: 70, y: PAGE_HEIGHT - 520, w: PAGE_WIDTH - 140, h: 300, rotation: 0, opacity: 1, name: "title",
      style: { font: "serif", size: 84, color, align: "center", bold: true, italic: false, lineHeight: 1.12 } });
    if (project.authorName) page.elements.push({ id: studioId(), type: "text", text: project.authorName, x: 70, y: PAGE_HEIGHT - 170, w: PAGE_WIDTH - 140, h: 70, rotation: 0, opacity: 1, name: "author",
      style: { font: "sans", size: 42, color, align: "center", bold: false, italic: false, lineHeight: 1.2 } });
  }
  return page;
}

function comicPages(comic: ComicProject): VisualPage[] {
  return comic.pages.filter(page => !page.isBlank()).map(page => {
    const rects = panelRects(page.layout.id), elements: VisualElement[] = [];
    page.panels.forEach((panel, index) => {
      const rect = rects[index];
      if (!rect) return;
      const x = Math.round(rect.x * scale), y = Math.round(rect.y * scale), w = Math.round(rect.width * scale), h = Math.round(rect.height * scale);
      // A page brought in whole (one image shown entire, no balloons) stays an image, without a frame.
      if (page.layout.id === "single" && panel.imageId && panel.fit === "contain" && panel.balloons.length === 0) {
        elements.push({ id: studioId(), type: "image", imageId: panel.imageId, fit: "contain", x: 0, y: 0, w: PAGE_WIDTH, h: PAGE_HEIGHT, rotation: 0, opacity: 1 });
        return;
      }
      elements.push({ id: studioId(), type: "frame", imageId: panel.imageId, fit: panel.fit, x, y, w, h, rotation: 0, opacity: 1, stroke: "#111111", strokeWidth: 5, fill: "#f4f2ee", name: panel.description.slice(0, 80) || undefined });
      let by = y + 16;
      for (const balloon of panel.balloons) {
        if (!balloon.body.trim()) continue;
        const bw = Math.min(Math.round(w * 0.6), 470), bh = Math.min(220, 70 + Math.ceil(balloon.body.length / 22) * 36);
        elements.push({ id: studioId(), type: "balloon", style: balloon.kind, text: balloon.body, speaker: balloon.speaker, x: balloon.kind === "caption" ? x + 14 : x + w - bw - 14, y: by, w: bw, h: bh,
          rotation: 0, opacity: 1, tail: balloon.kind === "caption" ? null : { x: 0.3, y: 1.35 }, textStyle: { ...BALLOON_TEXT, bold: balloon.kind !== "caption" } });
        by += bh + 14;
      }
    });
    return { id: studioId(), background: "#ffffff", elements };
  });
}

/** The frames of a page template (the comic layouts), in page units, ready to receive art. */
export function templateFrames(layout: ComicLayoutId): FrameEl[] {
  return panelRects(layout).map(rect => ({ id: studioId(), type: "frame" as const, imageId: null, fit: "cover" as const, x: Math.round(rect.x * scale), y: Math.round(rect.y * scale),
    w: Math.round(rect.width * scale), h: Math.round(rect.height * scale), rotation: 0, opacity: 1, stroke: "#111111", strokeWidth: 5, fill: "#f4f2ee" }));
}

/** Every image a visual document uses: the image store keeps them, and erases them with the project. */
export function visualImageIds(document: VisualDocument): string[] {
  const ids = new Set<string>();
  for (const page of [document.cover, ...document.pages]) for (const element of page.elements) {
    if ((element.type === "image" || element.type === "frame") && element.imageId) ids.add(element.imageId);
  }
  return [...ids];
}

/** A page is blank when it has no element at all. */
export function pageIsBlank(page: VisualPage): boolean { return page.elements.length === 0; }

/** The most points one stroke keeps (a long stroke is thinned, not cut): a page stays light to save and draw. */
export const PAINT_MAX_POINTS = 2000;
export const PAINT_SIZE_RANGE = { min: 2, max: 400 } as const;

/**
 * A stroke from the points the pointer went through (page units): its box is the points' bounds
 * plus half the brush, and the points are kept relative to that box. Null: nothing to paint.
 */
export function paintElement(pagePoints: readonly number[], color: string, size: number): PaintEl | null {
  const count = Math.floor(pagePoints.length / 2);
  if (count < 1 || !pagePoints.slice(0, count * 2).every(Number.isFinite)) return null;
  const width = Math.max(PAINT_SIZE_RANGE.min, Math.min(PAINT_SIZE_RANGE.max, size));
  const step = Math.max(1, Math.ceil(count / PAINT_MAX_POINTS));
  const kept: number[] = [];
  for (let index = 0; index < count; index += step) kept.push(pagePoints[index * 2]!, pagePoints[index * 2 + 1]!);
  if (step > 1) kept.push(pagePoints[(count - 1) * 2]!, pagePoints[(count - 1) * 2 + 1]!);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let index = 0; index < kept.length; index += 2) { minX = Math.min(minX, kept[index]!); maxX = Math.max(maxX, kept[index]!); minY = Math.min(minY, kept[index + 1]!); maxY = Math.max(maxY, kept[index + 1]!); }
  const half = width / 2, x = minX - half, y = minY - half;
  const round = (value: number): number => Math.round(value * 10) / 10;
  return { id: studioId(), type: "paint", color: /^#[0-9a-f]{6}$/i.test(color) ? color : "#ffffff", size: width, x: round(x), y: round(y),
    w: Math.max(10, round(maxX - minX + width)), h: Math.max(10, round(maxY - minY + width)), rotation: 0, opacity: 1,
    points: kept.map((value, index) => round(value - (index % 2 === 0 ? x : y))) };
}

/** A stored stroke, checked: points as numbers, within the limits (null: not a stroke worth keeping). */
function readPaint(element: PaintEl): PaintEl | null {
  if (!Array.isArray(element.points) || element.points.length < 2 || element.points.length > PAINT_MAX_POINTS * 2 + 2 || !element.points.every(value => typeof value === "number" && Number.isFinite(value))) return null;
  if (typeof element.size !== "number" || !Number.isFinite(element.size)) return null;
  return { ...element, size: Math.max(PAINT_SIZE_RANGE.min, Math.min(PAINT_SIZE_RANGE.max, element.size)), color: /^#[0-9a-f]{6}$/i.test(element.color) ? element.color : "#ffffff" };
}

/** The document read back from storage, whatever was really there (null: not a visual document). */
export function readVisualDocument(value: unknown): VisualDocument | null {
  const doc = value as VisualDocument | null;
  if (!doc || doc.schema !== 2 || typeof doc.projectId !== "string" || !doc.cover || !Array.isArray(doc.pages)) return null;
  const page = (item: VisualPage): VisualPage => {
    const value: VisualPage = { id: typeof item?.id === "string" ? item.id : studioId(), background: typeof item?.background === "string" ? item.background : "#ffffff",
      elements: Array.isArray(item?.elements) ? item.elements.filter(element => element && typeof element.id === "string" && ["text", "image", "frame", "balloon", "shape", "paint"].includes(element.type))
        .flatMap((element): VisualElement[] => { if (element.type !== "paint") return [element]; const paint = readPaint(element); return paint ? [paint] : []; }) : [] };
    // Only a height within the limits is kept; anything else is the Estúdio's 2:3 page.
    if (item && pageHeight(item) !== PAGE_HEIGHT) value.height = pageHeight(item);
    return value;
  };
  return { schema: 2, projectId: doc.projectId, width: PAGE_WIDTH, height: PAGE_HEIGHT, revision: Number(doc.revision) || 0, cover: page(doc.cover), pages: doc.pages.map(page) };
}
