import { AiError, type AiProvider, type AiProviderId, type AiReply, type AiRequest } from "../AiTypes";

/**
 * What every HTTP provider shares: one POST with JSON, the HTTP status translated into an
 * AiError, and the reply's text. A subclass only says where to send, which headers, how to
 * write the body and where the text is in the answer.
 *
 * Plain fetch() on purpose: no SDK in the bundle and nothing loaded before the Studio is opened.
 * The official SDKs (@anthropic-ai/sdk, openai) can take this class's place later without any
 * change to the editors (docs/STUDIO.md).
 */
export abstract class HttpAiProvider implements AiProvider {
  public abstract readonly id: AiProviderId;

  protected constructor(public readonly model: string, private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}

  protected abstract endpoint(): string;
  protected abstract headers(): Record<string, string>;
  protected abstract body(request: AiRequest): unknown;
  protected abstract text(answer: unknown): string;

  public async complete(request: AiRequest): Promise<AiReply> {
    let response: Response;
    try {
      response = await this.fetcher(this.endpoint(), { method: "POST", headers: { "content-type": "application/json", ...this.headers() },
        body: JSON.stringify(this.body(request)), signal: request.signal });
    } catch (error) { throw AiError.from(error); }
    if (!response.ok) throw new AiError(HttpAiProvider.code(response.status), `HTTP ${response.status}`);
    let answer: unknown;
    try { answer = await response.json(); } catch (error) { throw AiError.from(error); }
    const text = this.text(answer).trim();
    if (!text) throw new AiError("EMPTY");
    return { text, provider: this.id, model: this.model };
  }

  private static code(status: number): AiError["code"] {
    if (status === 401 || status === 403) return "INVALID_KEY";
    if (status === 429) return "RATE_LIMITED";
    return "PROVIDER";
  }
}
