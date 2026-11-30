import type { BookProject } from "../domain/BookProject";
import { COMIC_BALLOON_KINDS, type ComicBalloonKind, type ComicPage, type ComicPanelScript, type ComicProject } from "../domain/ComicProject";
import type { AiConnectionService } from "./AiConnectionService";
import { AiError } from "./AiTypes";

/** The language the person uses Lumeo in: the AI answers in it. */
export type StudioLanguage = "pt-BR" | "pt-PT" | "en-US" | "es";

const LANGUAGE_NAMES: Readonly<Record<StudioLanguage, string>> = {
  "pt-BR": "Brazilian Portuguese", "pt-PT": "European Portuguese", "en-US": "American English", es: "Spanish",
};

/** Long works are sent from their end: the part closest to what is being written matters most. */
const CONTEXT_LIMIT = 24_000;
const tail = (value: string): string => value.length > CONTEXT_LIMIT ? `…${value.slice(-CONTEXT_LIMIT)}` : value;

/**
 * The writing help the editors offer. It turns a project into a request, sends it to whatever AI
 * the person connected (AiConnectionService) and gives back text ready to show for approval:
 * nothing it returns is written into a project without the person choosing "Inserir"/"Aplicar".
 *
 * The author is always the person: the instructions ask the AI to keep their voice, characters
 * and choices, and to suggest rather than take over.
 */
export class StudioAssistant {
  public constructor(private readonly connections: AiConnectionService, private readonly language: () => StudioLanguage) {}

  /** The next passage of a chapter, in the author's voice. */
  public async continueChapter(book: BookProject, chapterId: string, idea: string, signal?: AbortSignal): Promise<string> {
    const chapter = book.chapter(chapterId);
    const reply = await this.ask(this.system("You are a writing partner helping an author write their own novel."
      + " Continue the current chapter with the next 2 to 4 paragraphs, keeping the author's voice, tense, point of view and characters."
      + " Write only the new prose: no titles, notes or explanations."),
      `Book title: ${book.title || "(untitled)"}\n\nThe book so far:\n${tail(book.plainText())}\n\nCurrent chapter: ${chapter?.title || "(untitled)"}`
      + (idea.trim() ? `\n\nWhat the author wants to happen next: ${idea.trim()}` : ""), signal);
    return reply;
  }

  /** A short list of directions the chapter could take; the author picks or ignores them. */
  public async chapterIdeas(book: BookProject, chapterId: string, idea: string, signal?: AbortSignal): Promise<string> {
    const chapter = book.chapter(chapterId);
    return this.ask(this.system("You are a story editor. Suggest 5 short, distinct ideas for where this chapter could go next,"
      + " consistent with what is already written. One idea per line, starting with \"• \". No introduction."),
      `Book title: ${book.title || "(untitled)"}\n\n${tail(book.plainText())}\n\nChapter: ${chapter?.title || "(untitled)"}`
      + (idea.trim() ? `\n\nThe author is thinking about: ${idea.trim()}` : ""), signal);
  }

  /** A script for one comic page, panel by panel, shaped to the page's layout. */
  public async scriptPage(comic: ComicProject, page: ComicPage, idea: string, signal?: AbortSignal): Promise<ComicPanelScript[]> {
    const index = comic.pages.indexOf(page) + 1, count = page.panels.length;
    const reply = await this.ask(this.system(`You are a comic book scriptwriter helping an author script page ${index} of their comic.`
      + ` Write exactly ${count} panels. Answer ONLY with JSON, no markdown: {"panels":[{"description":"what the panel shows",`
      + ` "balloons":[{"kind":"speech|thought|caption","speaker":"character name or empty for captions","text":"..."}]}]}.`
      + " Keep balloons short, as in real comics (at most 2 per panel)."),
      `Comic title: ${comic.title || "(untitled)"}\n\nThe comic so far:\n${tail(comic.plainText())}`
      + (idea.trim() ? `\n\nWhat this page should show: ${idea.trim()}` : ""), signal, 3000);
    return StudioAssistant.parseScript(reply, count);
  }

  /** The AI's JSON, read leniently: a fenced block, extra text around it, missing fields. */
  public static parseScript(reply: string, count: number): ComicPanelScript[] {
    const start = reply.indexOf("{"), end = reply.lastIndexOf("}");
    let panels: unknown[] = [];
    try { const parsed = JSON.parse(start >= 0 && end > start ? reply.slice(start, end + 1) : reply) as { panels?: unknown }; panels = Array.isArray(parsed.panels) ? parsed.panels : []; }
    catch { /* not JSON: the whole answer becomes the first panel's description */ }
    if (panels.length === 0) return [{ description: reply.trim(), balloons: [] }];
    return panels.slice(0, count).map(value => {
      const panel = value as { description?: unknown; balloons?: unknown };
      const balloons = Array.isArray(panel.balloons) ? panel.balloons : [];
      return {
        description: typeof panel.description === "string" ? panel.description : "",
        balloons: balloons.slice(0, 4).map(item => {
          const balloon = item as { kind?: unknown; speaker?: unknown; text?: unknown };
          const kind = COMIC_BALLOON_KINDS.includes(balloon.kind as ComicBalloonKind) ? balloon.kind as ComicBalloonKind : "speech";
          return { kind, speaker: kind === "caption" ? "" : typeof balloon.speaker === "string" ? balloon.speaker : "", body: typeof balloon.text === "string" ? balloon.text : "" };
        }),
      };
    });
  }

  private system(role: string): string {
    return `${role} Always write in ${LANGUAGE_NAMES[this.language()]}. The author owns the work: respect their characters, world and choices.`;
  }

  private async ask(system: string, content: string, signal?: AbortSignal, maxTokens = 2048): Promise<string> {
    const provider = await this.connections.provider();
    const reply = await provider.complete({ system, messages: [{ role: "user", content }], maxTokens, signal });
    if (!reply.text.trim()) throw new AiError("EMPTY");
    return reply.text.trim();
  }
}
