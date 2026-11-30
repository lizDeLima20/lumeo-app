import { Capacitor, registerPlugin } from "@capacitor/core";

/** The kind of network the device is on; never an address, a network name or a DNS server. */
export interface NetworkSnapshot {
  sdk?: number; transport?: "wifi" | "cellular" | "ethernet" | "vpn" | "other" | "none"; vpn?: boolean; validated?: boolean;
  captivePortal?: boolean; metered?: boolean; ipv4?: boolean; ipv6?: boolean; dnsServers?: number; privateDns?: "off" | "opportunistic" | "strict"; error?: string;
}
interface NetworkDiagnosticsPlugin {
  snapshot(): Promise<NetworkSnapshot>;
  log(options: { event: string; data: Record<string, unknown> }): Promise<void>;
  addListener(event: "change", listener: (value: NetworkSnapshot & { reason?: string }) => void): Promise<{ remove(): Promise<void> }>;
}
const native = registerPlugin<NetworkDiagnosticsPlugin>("NetworkDiagnostics");

export class NativeNetworkDiagnostics {
  private static get android(): boolean { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android"; }
  public static async snapshot(): Promise<NetworkSnapshot | null> {
    if (!NativeNetworkDiagnostics.android) return null;
    try { return await native.snapshot(); } catch { return null; }
  }
  /** A download step in Android's log (tag LumeoDownload): event and codes only, never names or links. */
  public static log(event: string, data: Record<string, string | number | boolean | null | undefined>): void {
    if (!NativeNetworkDiagnostics.android) return;
    void native.log({ event, data }).catch(() => undefined);
  }
  /** Called when the network changes (Wi-Fi, mobile data, lost, back). Returns a function that stops it. */
  public static onChange(listener: (value: NetworkSnapshot & { reason?: string }) => void): () => void {
    if (!NativeNetworkDiagnostics.android) return () => undefined;
    const handle = native.addListener("change", listener).catch(() => null);
    return () => { void handle.then(value => value?.remove()); };
  }
}
