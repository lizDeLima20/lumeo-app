import { StudioProject, field, list, studioId, text, type StudioProjectRecord } from "./StudioProject";

export type ComicBalloonKind = "speech" | "thought" | "caption";
export const COMIC_BALLOON_KINDS: readonly ComicBalloonKind[] = ["speech", "thought", "caption"];

/** A balloon of a panel: who speaks (none for a caption) and what. */
export class ComicBalloon {
  public constructor(public readonly id: string, public kind: ComicBalloonKind, public speaker: string, public body: string) {}

  public toJSON(): { id: string; kind: ComicBalloonKind; speaker: string; body: string } {
    return { id: this.id, kind: this.kind, speaker: this.speaker, body: this.body };
  }

  public static fromJSON(value: unknown): ComicBalloon {
    const kind = field(value, "kind");
    return new ComicBalloon(text(field(value, "id")) || studioId(), COMIC_BALLOON_KINDS.includes(kind as ComicBalloonKind) ? kind as ComicBalloonKind : "speech",
      text(field(value, "speaker"), 120), text(field(value, "body"), 2000));
  }
}

/** One panel: what it shows (the script line the artist draws from) and its balloons. The
 *  drawing itself is a later step (see docs/STUDIO.md, "Próximos passos"). */
export class ComicPanel {
  public constructor(public readonly id: string, public description: string, public readonly balloons: ComicBalloon[] = []) {}

  public isBlank(): boolean { return !this.description.trim() && this.balloons.every(balloon => !balloon.body.trim() && !balloon.speaker.trim()); }

  public toJSON(): unknown { return { id: this.id, description: this.description, balloons: this.balloons.map(balloon => balloon.toJSON()) }; }

  public static fromJSON(value: unknown): ComicPanel {
    return new ComicPanel(text(field(value, "id")) || studioId(), text(field(value, "description"), 4000), list(field(value, "balloons")).map(ComicBalloon.fromJSON));
  }
}

export type ComicLayoutId = "single" | "two-rows" | "three-rows" | "grid" | "hero";

/** How a page is divided. Each layout says how many panels it has; the editor draws it. */
export class ComicPageLayout {
  private static readonly ALL = new Map<string, ComicPageLayout>();

  public static readonly SINGLE = new ComicPageLayout("single", 1);
  public static readonly TWO_ROWS = new ComicPageLayout("two-rows", 2);
  public static readonly THREE_ROWS = new ComicPageLayout("three-rows", 3);
  public static readonly GRID = new ComicPageLayout("grid", 4);
  public static readonly HERO = new ComicPageLayout("hero", 3);

  private constructor(public readonly id: ComicLayoutId, public readonly panelCount: number) { ComicPageLayout.ALL.set(id, this); }

  public static get all(): readonly ComicPageLayout[] { return [...ComicPageLayout.ALL.values()]; }

  public static from(id: unknown): ComicPageLayout { return ComicPageLayout.ALL.get(String(id)) ?? ComicPageLayout.THREE_ROWS; }
}

/** One page of the comic, with exactly as many panels as its layout. */
export class ComicPage {
  public constructor(public readonly id: string, private pageLayout: ComicPageLayout, private readonly panelList: ComicPanel[]) { this.fit(); }

  public get layout(): ComicPageLayout { return this.pageLayout; }
  public get panels(): readonly ComicPanel[] { return this.panelList; }

  /** A smaller layout keeps the panels that have something in them, as far as they fit. */
  public changeLayout(layout: ComicPageLayout): void {
    this.pageLayout = layout;
    if (this.panelList.length > layout.panelCount) {
      const kept = [...this.panelList.filter(panel => !panel.isBlank()), ...this.panelList.filter(panel => panel.isBlank())].slice(0, layout.panelCount);
      this.panelList.splice(0, this.panelList.length, ...this.panelList.filter(panel => kept.includes(panel)));
    }
    this.fit();
  }

  public isBlank(): boolean { return this.panelList.every(panel => panel.isBlank()); }

  private fit(): void { while (this.panelList.length < this.pageLayout.panelCount) this.panelList.push(new ComicPanel(studioId(), "")); }

  public toJSON(): unknown { return { id: this.id, layout: this.pageLayout.id, panels: this.panelList.map(panel => panel.toJSON()) }; }

  public static create(layout: ComicPageLayout = ComicPageLayout.THREE_ROWS): ComicPage { return new ComicPage(studioId(), layout, []); }

  public static fromJSON(value: unknown): ComicPage {
    return new ComicPage(text(field(value, "id")) || studioId(), ComicPageLayout.from(field(value, "layout")), list(field(value, "panels")).map(ComicPanel.fromJSON));
  }
}

/** A panel as the AI scripts it, before it is written into the page. */
export interface ComicPanelScript { description: string; balloons: { kind: ComicBalloonKind; speaker: string; body: string }[] }

/** A comic created in the Studio: an ordered list of pages. A comic always has one page. */
export class ComicProject extends StudioProject {
  public readonly kind = "comic" as const;
  private readonly pageList: ComicPage[];

  private constructor(id: string, title: string, createdAt: string, updatedAt: string, pages: ComicPage[]) {
    super(id, title, createdAt, updatedAt);
    this.pageList = pages.length > 0 ? pages : [ComicPage.create()];
  }

  public static create(title: string): ComicProject {
    const now = new Date().toISOString();
    return new ComicProject(studioId(), title, now, now, []);
  }

  public static fromRecord(record: StudioProjectRecord): ComicProject {
    return new ComicProject(record.id, record.title, record.createdAt, record.updatedAt, list(field(record.content, "pages")).map(ComicPage.fromJSON));
  }

  public get pages(): readonly ComicPage[] { return this.pageList; }

  /** The page at a position, else the nearest one: a comic is never without a page. */
  public pageAt(index: number): ComicPage {
    return this.pageList[Math.min(Math.max(0, index), this.pageList.length - 1)] as ComicPage;
  }

  public addPage(after?: number): ComicPage {
    const page = ComicPage.create(this.pageList[after ?? this.pageList.length - 1]?.layout);
    this.pageList.splice(after === undefined ? this.pageList.length : after + 1, 0, page); this.touch(); return page;
  }

  /** The last page is never removed: it is emptied instead. */
  public removePage(id: string): void {
    const index = this.pageList.findIndex(page => page.id === id);
    if (index < 0) return;
    if (this.pageList.length === 1) this.pageList[0] = ComicPage.create(this.pageAt(0).layout);
    else this.pageList.splice(index, 1);
    this.touch();
  }

  public changeLayout(pageId: string, layout: ComicPageLayout): void { this.pageList.find(page => page.id === pageId)?.changeLayout(layout); this.touch(); }

  /** Panel or balloon edited in place by the editor: only the date changes here. */
  public edited(): void { this.touch(); }

  public addBalloon(panel: ComicPanel, kind: ComicBalloonKind = "speech"): ComicBalloon {
    const balloon = new ComicBalloon(studioId(), kind, "", ""); panel.balloons.push(balloon); this.touch(); return balloon;
  }

  public removeBalloon(panel: ComicPanel, balloonId: string): void {
    const index = panel.balloons.findIndex(balloon => balloon.id === balloonId);
    if (index >= 0) { panel.balloons.splice(index, 1); this.touch(); }
  }

  /** A page script from the AI, written panel by panel; panels the script does not reach stay as they were. */
  public applyScript(pageId: string, script: readonly ComicPanelScript[]): void {
    const page = this.pageList.find(value => value.id === pageId);
    if (!page) return;
    page.panels.forEach((panel, index) => {
      const scripted = script[index];
      if (!scripted) return;
      panel.description = scripted.description;
      panel.balloons.splice(0, panel.balloons.length, ...scripted.balloons.map(balloon => new ComicBalloon(studioId(), balloon.kind, balloon.speaker, balloon.body)));
    });
    this.touch();
  }

  public isBlank(): boolean { return this.pageList.every(page => page.isBlank()); }

  public plainText(): string {
    return this.pageList.map((page, pageIndex) => [`## Page ${pageIndex + 1}`, ...page.panels.map((panel, panelIndex) => [
      `Panel ${panelIndex + 1}: ${panel.description}`,
      ...panel.balloons.map(balloon => `  [${balloon.kind}] ${balloon.speaker ? `${balloon.speaker}: ` : ""}${balloon.body}`),
    ].join("\n"))].join("\n")).join("\n\n");
  }

  protected content(): unknown { return { pages: this.pageList.map(page => page.toJSON()) }; }
}
