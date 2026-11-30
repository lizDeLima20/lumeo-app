import type { AiProviderDescription } from "./AiProviderCatalog";
import { AiError } from "./AiTypes";
import type { AiCredential } from "./AiConnectionStore";

/**
 * "Entrar com a conta": how a person uses their provider account instead of typing a key.
 *
 * Today neither Anthropic nor OpenAI offers third-party apps a sign-in that returns a token for
 * their API (the "login" of Claude Code and Codex belongs to those first-party tools and is not
 * open to other apps). So the working path is KeyPageAccountLogin: it opens the provider's own
 * page, the person signs in there, creates a key and pastes it back. When a provider opens an
 * OAuth flow for third-party apps, an OAuthAccountLogin implementing this same interface returns
 * the token and nothing else in the Studio changes (docs/STUDIO.md, "Login com a conta").
 */
export interface AiAccountLogin {
  /** True when signIn() itself returns a credential; false when it only opens the key page. */
  readonly returnsCredential: boolean;
  signIn(provider: AiProviderDescription): Promise<AiCredential | null>;
}

/** Opens the provider's API-key page in the system browser; the person pastes the key back. */
export class KeyPageAccountLogin implements AiAccountLogin {
  public readonly returnsCredential = false;

  public constructor(private readonly open: (url: string) => void = url => { window.open(url, "_blank", "noopener,noreferrer"); }) {}

  public async signIn(provider: AiProviderDescription): Promise<null> {
    this.open(provider.keyPage);
    return null;
  }
}

/** The slot for a real OAuth sign-in, refused until a provider offers one to third-party apps. */
export class UnavailableOAuthLogin implements AiAccountLogin {
  public readonly returnsCredential = true;
  public async signIn(): Promise<never> { throw new AiError("UNSUPPORTED"); }
}
