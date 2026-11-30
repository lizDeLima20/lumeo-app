/** The AI providers a person can connect to the Studio. A new one adds its id here, a class in
 *  ./providers and an entry in AiProviderCatalog. */
export type AiProviderId = "anthropic" | "openai";

/** How the person connected: their own API key, or (prepared, see AiAccountLogin) their account. */
export type AiAuthMethod = "api-key" | "account";

export interface AiMessage { readonly role: "user" | "assistant"; readonly content: string }

export interface AiRequest {
  /** What the assistant is and how it answers (StudioPrompts). */
  readonly system: string;
  readonly messages: readonly AiMessage[];
  readonly maxTokens?: number;
  readonly signal?: AbortSignal;
}

export interface AiReply { readonly text: string; readonly provider: AiProviderId; readonly model: string }

/** One provider able to answer a request. Implementations never keep anything about the request. */
export interface AiProvider {
  readonly id: AiProviderId;
  readonly model: string;
  complete(request: AiRequest): Promise<AiReply>;
}

/** Why a request failed, in terms the screen can explain (studio.ai.error.*). */
export type AiErrorCode = "NOT_CONNECTED" | "MISSING_KEY" | "INVALID_KEY" | "RATE_LIMITED" | "NETWORK" | "PROVIDER" | "UNSUPPORTED" | "EMPTY" | "CANCELLED";

export class AiError extends Error {
  public constructor(public readonly code: AiErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "AiError";
  }

  public static from(error: unknown): AiError {
    if (error instanceof AiError) return error;
    if (error instanceof DOMException && error.name === "AbortError") return new AiError("CANCELLED");
    // fetch() rejects only when the request could not be made at all (no network, blocked).
    if (error instanceof TypeError) return new AiError("NETWORK", error.message);
    return new AiError("PROVIDER", error instanceof Error ? error.message : undefined);
  }
}
