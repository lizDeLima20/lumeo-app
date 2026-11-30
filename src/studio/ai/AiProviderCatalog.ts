import type { AiProvider, AiProviderId } from "./AiTypes";
import { AnthropicProvider } from "./providers/AnthropicProvider";
import { OpenAiProvider } from "./providers/OpenAiProvider";

/** What the connection dialog shows about a provider, and how to build it from a key. */
export interface AiProviderDescription {
  readonly id: AiProviderId;
  /** A brand name, the same in every language. */
  readonly label: string;
  /** Where the person signs in to their account and creates an API key. */
  readonly keyPage: string;
  /** Suggested models; any other model name the provider accepts can be typed. */
  readonly models: readonly string[];
  readonly defaultModel: string;
  /** The beginning every key of this provider has: a quick check before any request. */
  readonly keyPrefix: string;
  build(apiKey: string, model: string): AiProvider;
}

/**
 * The providers the Studio can talk to. Model names change over time: the defaults below are the
 * current ones and the person can type another in the dialog (docs/STUDIO.md, "Modelos").
 */
export class AiProviderCatalog {
  private readonly entries: readonly AiProviderDescription[] = [
    { id: "anthropic", label: "Claude", keyPage: "https://console.anthropic.com/settings/keys",
      models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], defaultModel: "claude-opus-5-5", keyPrefix: "sk-ant-",
      build: (apiKey, model) => new AnthropicProvider(apiKey, model) },
    { id: "openai", label: "ChatGPT (OpenAI)", keyPage: "https://platform.openai.com/api-keys",
      models: ["gpt-5", "gpt-5-mini"], defaultModel: "gpt-5", keyPrefix: "sk-",
      build: (apiKey, model) => new OpenAiProvider(apiKey, model) },
  ];

  public get all(): readonly AiProviderDescription[] { return this.entries; }

  public describe(id: AiProviderId): AiProviderDescription {
    const found = this.entries.find(entry => entry.id === id);
    if (!found) throw new Error(`Unknown AI provider: ${id}`);
    return found;
  }
}
