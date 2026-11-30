import { Capacitor, registerPlugin } from "@capacitor/core";
import type { ExportedFile } from "./StudioExportService";

interface StudioFilesPlugin {
  /** Android's share sheet with the file (Drive, Files, e-mail...): the person chooses where it goes. */
  share(options: { name: string; mimeType: string; base64: string }): Promise<{ outcome: "opened" | "failed" }>;
}
const NativeStudioFiles = registerPlugin<StudioFilesPlugin>("LumeoStudioFiles");

export type SaveOutcome = "downloaded" | "shared" | "failed";

/**
 * Hands an exported file to the person. In a browser: a normal download. On Android: the system
 * share sheet with the file (WebViews do not download blob links), from which it can be saved
 * in Files, sent to Drive, to e-mail... Only when the person asked for it.
 */
export class StudioFileSaver {
  public static readonly MAX_SHARE_BYTES = 80 * 1024 * 1024;

  public async save(file: ExportedFile): Promise<SaveOutcome> {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
      if (!Capacitor.isPluginAvailable("LumeoStudioFiles") || file.bytes.length > StudioFileSaver.MAX_SHARE_BYTES) return "failed";
      const result = await NativeStudioFiles.share({ name: file.name, mimeType: file.mimeType, base64: base64(file.bytes) }).catch(() => ({ outcome: "failed" as const }));
      return result.outcome === "opened" ? "shared" : "failed";
    }
    const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mimeType }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = file.name; anchor.rel = "noreferrer"; anchor.style.display = "none";
    document.body.append(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return "downloaded";
  }
}

/** Bytes as base64, in slices (a whole book at once would overflow String.fromCharCode). */
export function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}
