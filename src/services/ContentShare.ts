import { Capacitor, registerPlugin, type Plugin } from "@capacitor/core";
import { I18nManager } from "../i18n/I18nManager";
import { LUMEO_PLAY_URL } from "./ShareLumeo";
import { NativeNetworkDiagnostics } from "./NativeNetworkDiagnostics";

/** What was finished: a book, a comic or an audiobook. */
export type ShareKind = "book" | "comic" | "audiobook";
/** Where the work came from: a Google Drive folder the person added, the phone, or anything else
 *  (Lumeo's catalogue, a collection published by the server). */
export type ShareOrigin = "drive" | "device" | "other";

/** A finished work and how it can be shared. Built by ShareContentResolver from what is stored, never guessed. */
export interface ShareableContent {
  kind: ShareKind; id: string; title: string; cover?: string;
  origin: ShareOrigin;
  /** The Google Drive folder it came from, exactly as the person added it (GoogleDriveLibrarySource.folderUrl). */
  folder: { url: string } | null;
}

export type ShareTarget = "whatsapp" | "email" | "sms" | "chooser";
export interface ShareTargets { whatsapp: boolean; email: boolean; sms: boolean; }

/** The ways offered, in the reader's language: pt-BR puts WhatsApp first; English offers WhatsApp,
 *  e-mail and messages (SMS/RCS); pt-PT and es keep Android's own choice of apps. The system's full
 *  list is always there too. */
export function shareTargetsFor(locale: string, available: ShareTargets): ShareTarget[] {
  const offered: ShareTarget[] = locale === "pt-BR" ? ["whatsapp"] : locale === "en-US" ? ["whatsapp", "email", "sms"] : [];
  return [...offered.filter(target => available[target as keyof ShareTargets]), "chooser"];
}

const t = (key: Parameters<typeof I18nManager.shared.t>[0], parameters?: Readonly<Record<string, string | number>>) => I18nManager.shared.t(key, parameters);

/** The folder message. Lumeo's Play link comes FIRST: WhatsApp (like most apps) builds its preview
 *  from the first link in a message, and the Play page gives that preview Lumeo's name and official
 *  icon; with the Drive link first it showed "Google Drive". Then the folder, exactly as the person
 *  added it, and the short way in: "Adicionar link" and its type. */
export function contentFolderMessage(content: Pick<ShareableContent, "kind" | "title" | "folder">): string {
  if (!content.folder) throw new Error("NO_FOLDER");
  const type = content.kind === "comic" ? t("drive.typeComics") : content.kind === "audiobook" ? t("drive.typeAudiobooks") : t("drive.books");
  const emoji = content.kind === "comic" ? "💥" : content.kind === "audiobook" ? "🎧" : "📖";
  return t("share.message.folder", { emoji, title: plain(content.title), play: LUMEO_PLAY_URL, folder: content.folder.url, addLink: t("drawer.addLink"), type });
}

/** A title says what the work is and nothing more: no link can ride along inside it. */
function plain(title: string): string { return title.replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, "").replace(/\s+/g, " ").trim().slice(0, 140) || "Lumeo"; }

interface ContentSharePlugin extends Plugin {
  targets(): Promise<ShareTargets>;
  shareLink(options: { text: string; title: string; subject: string; target: ShareTarget }): Promise<void>;
}
const NativeContentShare = registerPlugin<ContentSharePlugin>("LumeoContentShare");

export type ContentShareOutcome = "opened" | "cancelled" | "failed";
/** Where a share stopped and why (Android's code), for the message shown and the diagnostic log. */
export type ShareStep = "send" | "validate";
export interface ContentShareResult { outcome: ContentShareOutcome; step?: ShareStep; code?: string; }

/** One step of a share in Android's log (logcat, tag LumeoDownload): the kind of work, the choice, the
 *  target, the step and Android's code. Never a title, a link, an id, a file name or a person. */
export function shareLog(event: string, data: Record<string, string | number | boolean | null | undefined>): void {
  NativeNetworkDiagnostics.log(`SHARE_${event}`, data);
}

/** The code a Capacitor rejection carries ("NO_TARGET", "INVALID_SHARE"...), or a generic one: never its message. */
export function shareErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Z_]{2,40}$/.test(code)) return code;
  const message = error instanceof Error ? error.message : "";
  if (/^[A-Z_]{2,40}$/.test(message)) return message;
  return error instanceof DOMException ? error.name.toUpperCase() : "UNKNOWN";
}

/** Sends a finished work's Google Drive folder link, always because the person asked and authorized it. */
export class ContentShare {
  public static get native(): boolean {
    return typeof window !== "undefined" && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LumeoContentShare");
  }

  public static async targets(): Promise<ShareTargets> {
    if (!ContentShare.native) return { whatsapp: false, email: false, sms: false };
    return NativeContentShare.targets().catch(() => ({ whatsapp: false, email: false, sms: false }));
  }

  /** Only after the person authorized it (ShareSheet asks first): the folder's own link and the recommendation. */
  public static async shareFolder(content: ShareableContent, target: ShareTarget): Promise<ContentShareResult> {
    if (!content.folder) { shareLog("RESULT", { kind: content.kind, choice: "folder", target, result: "failed", step: "validate", code: "NO_FOLDER" }); return { outcome: "failed", step: "validate", code: "NO_FOLDER" }; }
    const text = contentFolderMessage(content);
    if (ContentShare.native) {
      try {
        await NativeContentShare.shareLink({ text, title: t("share.sheet.heading", { title: plain(content.title) }), subject: plain(content.title), target });
        shareLog("RESULT", { kind: content.kind, choice: "folder", target, result: "opened" });
        return { outcome: "opened" };
      } catch (error) {
        const code = shareErrorCode(error);
        shareLog("RESULT", { kind: content.kind, choice: "folder", target, result: "failed", step: "send", code });
        return { outcome: "failed", step: "send", code };
      }
    }
    const web = typeof navigator !== "undefined" ? navigator : undefined;
    if (!web?.share) return { outcome: "failed", step: "send", code: "WEB_SHARE" };
    try { await web.share({ text }); return { outcome: "opened" }; }
    catch (error) { return error instanceof DOMException && error.name === "AbortError" ? { outcome: "cancelled" } : { outcome: "failed", step: "send", code: shareErrorCode(error) }; }
  }
}
