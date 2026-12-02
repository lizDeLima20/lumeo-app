import { Capacitor } from "@capacitor/core";

/**
 * Which Estúdio the person sees. The Lumeo Web (computer and phone browser) has the simpler
 * Estúdio: named tools, "Apagar", import from the device or a Google Drive link and "Publicar" in
 * the editor. The Android app keeps its Estúdio exactly as it is.
 */
export class StudioUi {
  /** Tests and the preview set this; null: decided by the platform. */
  public static override: boolean | null = null;
  public static get simple(): boolean { return StudioUi.override ?? !Capacitor.isNativePlatform(); }
}
