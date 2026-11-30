import { Capacitor, registerPlugin } from "@capacitor/core";
import type { LumeoServerHttp } from "../platform/LumeoServerHttp";
import type { SyncState, SyncStateStore, SyncTransport } from "./LibrarySyncEngine";
import type { StorageAdapter } from "../services/StorageService";

interface SyncPlugin { call(options: { route: string; data: Record<string, unknown> }): Promise<Record<string, unknown>> }
const NativeSync = registerPlugin<SyncPlugin>("LumeoSync");

/** Android: LumeoSyncPlugin adds the Firebase token natively (LumeoServer.java), as Premium does. */
export class NativeSyncTransport implements SyncTransport {
  public static get available(): boolean { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LumeoSync"); }
  public async call<T>(route: string, body: Record<string, unknown>): Promise<T> { return await NativeSync.call({ route, data: body }) as T; }
}

/** The Lumeo Web: HTTPS with the account's Firebase ID token. */
export class HttpSyncTransport implements SyncTransport {
  public constructor(private readonly server: LumeoServerHttp) {}
  public call<T>(route: string, body: Record<string, unknown>): Promise<T> { return this.server.call<T>(route, body); }
}

/** The sync cursor and hashes, in the account's own local settings (erased with the account). */
export class StoredSyncState implements SyncStateStore {
  private static readonly KEY = "librarySync:v1";
  public constructor(private readonly storage: StorageAdapter) {}
  public load(): Promise<SyncState | null> { return this.storage.load<SyncState>(StoredSyncState.KEY); }
  public save(state: SyncState): Promise<void> { return this.storage.save(StoredSyncState.KEY, state); }
}
