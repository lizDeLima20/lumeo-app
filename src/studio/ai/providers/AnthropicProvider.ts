import type { AiRequest } from "../AiTypes";
import { HttpAiProvider } from "./HttpAiProvider";

/**
 * Claude, through Anthropic's Messages API (POST /v1/messages) with the person's own API key.
 * The key goes straight from the phone to api.anthropic.com; the browser-access header is what
 * Anthropic asks for when the call is made from a web view instead of a server.
 */
export class AnthropicProvider extends HttpAiProvider {
  public readonly id = "anthropic" as const;

  public constructor(private readonly apiKey: string, model: string, fetcher?: typeof fetch) { super(model, fetcher); }

  protected endpoint(): string { return "https://api.anthropic.com/v1/messages"; }

  protected headers(): Record<string, string> {
    return { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" };
  }

  protected body(request: AiRequest): unknown {
    return { model: this.model, max_tokens: request.maxTokens ?? 2048, system: request.system,
      messages: request.messages.map(message => ({ role: message.role, content: message.content })) };
  }

  protected text(answer: unknown): string {
    const content = (answer as { content?: { type?: string; text?: string }[] })?.content;
    return Array.isArray(content) ? content.filter(block => block?.type === "text").map(block => block.text ?? "").join("") : "";
  }
}
