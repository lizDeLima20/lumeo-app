import type { AiRequest } from "../AiTypes";
import { HttpAiProvider } from "./HttpAiProvider";

/**
 * ChatGPT models, through OpenAI's Chat Completions API (POST /v1/chat/completions) with the
 * person's own API key. The key goes straight from the phone to api.openai.com.
 */
export class OpenAiProvider extends HttpAiProvider {
  public readonly id = "openai" as const;

  public constructor(private readonly apiKey: string, model: string, fetcher?: typeof fetch) { super(model, fetcher); }

  protected endpoint(): string { return "https://api.openai.com/v1/chat/completions"; }

  protected headers(): Record<string, string> { return { authorization: `Bearer ${this.apiKey}` }; }

  protected body(request: AiRequest): unknown {
    return { model: this.model, max_completion_tokens: request.maxTokens ?? 2048,
      messages: [{ role: "system", content: request.system }, ...request.messages.map(message => ({ role: message.role, content: message.content }))] };
  }

  protected text(answer: unknown): string {
    const choices = (answer as { choices?: { message?: { content?: unknown } }[] })?.choices;
    const content = Array.isArray(choices) ? choices[0]?.message?.content : undefined;
    return typeof content === "string" ? content : "";
  }
}
