import { Capacitor, registerPlugin } from "@capacitor/core";
import { I18nManager } from "../i18n/I18nManager";
import { LUMEO_PLAY_URL, type ShareOutcome } from "../services/ShareLumeo";
import { StorageService, type StorageAdapter } from "../services/StorageService";
import { AuthorDrive } from "./AuthorDrive";
import type { CommunityApi } from "./CommunityApi";
import { CommunityError, type AuthorProfile, type CommunityWork } from "./CommunityTypes";

/** Android's share sheet (LumeoSharePlugin), which only lets out text ending with Lumeo's official Play link. */
const NativeShare = registerPlugin<{ share(options: { text: string; title: string }): Promise<void> }>("LumeoShare");

export interface CommunityViewer { readonly displayName: string | null; readonly photoUrl: string | null }

/**
 * Comunidade Lumeo as one object for the screens: the server (CommunityApi), who the person is
 * there (author profile, moderator), the author's Drive, which Studio project became which
 * published work, and sharing a work with Lumeo's official link. One per signed-in account.
 */
export class LumeoCommunity {
  private profile: Promise<{ author: AuthorProfile | null; moderator: boolean }> | null = null;

  public constructor(public readonly api: CommunityApi, public readonly viewer: CommunityViewer,
    private readonly links: StorageAdapter = new StorageService("community"), public readonly drive: AuthorDrive | null = null) {}

  /** The demonstration Community of a test preview (not Lumeo's server): the screens say so. */
  public get demo(): boolean { return (this.api as { demo?: boolean }).demo === true; }

  /** The person's author profile and role (asked once, refreshed after a change). */
  public me(refresh = false): Promise<{ author: AuthorProfile | null; moderator: boolean }> {
    if (refresh || !this.profile) this.profile = this.api.me().catch(error => { this.profile = null; throw error; });
    return this.profile;
  }

  /** True when the server is not reachable or not deployed yet: the screens show "em breve". */
  public static closed(error: unknown): boolean {
    // A 404 about a work, an author, a comment... is an answer of a running server; any other 404
    // (the function not deployed: "Requested function was not found", an unknown route) means closed.
    const missingThing = ["WORK", "AUTHOR", "COMMENT", "REPORT", "PARENT", "TARGET"].includes(error instanceof CommunityError ? error.detail : "");
    return error instanceof CommunityError && (error.status === "UNAVAILABLE" || (error.status === "NOT_FOUND" && !missingThing));
  }

  /** The published work made from a Studio project (kept on this device, per account). */
  public async workOf(projectId: string): Promise<string | null> {
    const map = await this.links.load<Record<string, string>>("project-works") ?? {};
    return map[projectId] ?? null;
  }

  public async link(projectId: string, workId: string | null): Promise<void> {
    const map = { ...(await this.links.load<Record<string, string>>("project-works") ?? {}) };
    if (workId) map[projectId] = workId; else delete map[projectId];
    await this.links.save("project-works", map);
  }

  /** The work recommended with Lumeo's official link: the only link that leaves the app. */
  public shareMessage(work: Pick<CommunityWork, "id" | "title" | "authorName">, publicBase: string | null = LumeoCommunity.publicBase()): string {
    const clean = (value: string): string => value.replace(/[a-z]+:\/\//gi, "").replace(/\s+/g, " ").trim().slice(0, 120);
    const names = { title: clean(work.title), author: clean(work.authorName) };
    // The Lumeo Web shares the work's own public page; the Android app only ever lets out the Play link (LumeoSharePlugin).
    if (publicBase && !(Capacitor.getPlatform() === "android")) return `${I18nManager.shared.t("community.share.messageWeb", names)} ${publicBase}/obra/${encodeURIComponent(work.id)}`;
    return `${I18nManager.shared.t("community.share.message", names)} ${LUMEO_PLAY_URL}`;
  }

  /** The Lumeo Web's public address (VITE_LUMEO_PUBLIC_URL), https only; null until a domain is set. */
  public static publicBase(value: unknown = import.meta.env?.VITE_LUMEO_PUBLIC_URL): string | null {
    if (typeof value !== "string") return null;
    try { const url = new URL(value.trim()); return url.protocol === "https:" && !url.search && !url.hash ? url.origin : null; } catch { return null; }
  }

  /** The system share sheet on Android; the browser's sheet or the clipboard elsewhere. */
  public async share(work: Pick<CommunityWork, "id" | "title" | "authorName">): Promise<ShareOutcome> {
    const text = this.shareMessage(work), title = I18nManager.shared.t("community.share");
    if (typeof window !== "undefined" && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LumeoShare")) {
      try { await NativeShare.share({ text, title }); return "opened"; } catch { return "failed"; }
    }
    const web = typeof navigator !== "undefined" ? navigator : undefined;
    if (web?.share) {
      try { await web.share({ text }); return "opened"; }
      catch (error) { if (error instanceof DOMException && error.name === "AbortError") return "cancelled"; }
    }
    try { if (!web?.clipboard) return "failed"; await web.clipboard.writeText(text); return "copied"; } catch { return "failed"; }
  }

  public static get driveAvailable(): boolean { return AuthorDrive.available; }
}
