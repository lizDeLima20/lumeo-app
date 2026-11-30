import type { StorageAdapter } from "../../services/StorageService";
import type { AiAuthMethod, AiProviderId } from "./AiTypes";

/** What the Studio keeps to talk to the person's AI. */
export type AiCredential =
  | { readonly method: "api-key"; readonly apiKey: string }
  | { readonly method: "account"; readonly accessToken: string; readonly expiresAt?: number };

export interface AiConnection {
  readonly provider: AiProviderId;
  readonly model: string;
  readonly credential: AiCredential;
  readonly connectedAt: string;
}

/**
 * The AI connection, saved on this device only, under the account's namespace plus "studio-ai"
 * (lumeo:<account>:studio-ai:*): another account on the same phone never sees it, and deleting the
 * account erases it. It is never synced, backed up or sent anywhere but to the chosen provider.
 *
 * Before a public release, the key should move to the Android Keystore through a small native
 * plugin (docs/STUDIO.md, "Segurança da chave"); this class is the only place to change.
 */
export class AiConnectionStore {
  private static readonly KEY = "connection";

  public constructor(private readonly storage: StorageAdapter) {}

  public async load(): Promise<AiConnection | null> {
    const value = await this.storage.load<AiConnection>(AiConnectionStore.KEY);
    return AiConnectionStore.valid(value) ? value : null;
  }

  public save(connection: AiConnection): Promise<void> { return this.storage.save(AiConnectionStore.KEY, connection); }

  public clear(): Promise<void> { return this.storage.remove(AiConnectionStore.KEY); }

  private static valid(value: unknown): value is AiConnection {
    const connection = value as AiConnection | null;
    const methods: readonly AiAuthMethod[] = ["api-key", "account"];
    return Boolean(connection && (connection.provider === "anthropic" || connection.provider === "openai") && typeof connection.model === "string"
      && connection.credential && methods.includes(connection.credential.method));
  }
}
