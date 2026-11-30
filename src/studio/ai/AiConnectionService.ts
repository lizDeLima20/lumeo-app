import type { AiConnection, AiConnectionStore } from "./AiConnectionStore";
import { AiProviderCatalog, type AiProviderDescription } from "./AiProviderCatalog";
import { AiError, type AiProvider, type AiProviderId } from "./AiTypes";

/**
 * Connects, tests and forgets the person's AI. Everything else in the Studio asks it for the
 * current provider and never sees a key.
 */
export class AiConnectionService {
  public constructor(private readonly store: AiConnectionStore,
    public readonly catalog: AiProviderCatalog = new AiProviderCatalog()) {}

  public current(): Promise<AiConnection | null> { return this.store.load(); }

  /** The provider to send a request to; NOT_CONNECTED when there is none. */
  public async provider(): Promise<AiProvider> {
    const connection = await this.store.load();
    if (!connection) throw new AiError("NOT_CONNECTED");
    if (connection.credential.method !== "api-key") throw new AiError("UNSUPPORTED");
    return this.catalog.describe(connection.provider).build(connection.credential.apiKey, connection.model);
  }

  public describe(id: AiProviderId): AiProviderDescription { return this.catalog.describe(id); }

  /** Checks the key with a tiny request before saving it: a wrong key is never kept. */
  public async connectWithKey(provider: AiProviderId, apiKey: string, model: string, signal?: AbortSignal): Promise<AiConnection> {
    const description = this.catalog.describe(provider), key = apiKey.trim(), chosen = model.trim() || description.defaultModel;
    if (!key) throw new AiError("MISSING_KEY");
    if (!key.startsWith(description.keyPrefix)) throw new AiError("INVALID_KEY", "prefix");
    await description.build(key, chosen).complete({ system: "Reply with the single word: ok", messages: [{ role: "user", content: "ping" }], maxTokens: 16, signal });
    const connection: AiConnection = { provider, model: chosen, credential: { method: "api-key", apiKey: key }, connectedAt: new Date().toISOString() };
    await this.store.save(connection);
    return connection;
  }

  public disconnect(): Promise<void> { return this.store.clear(); }
}
