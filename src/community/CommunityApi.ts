import { Capacitor, registerPlugin } from "@capacitor/core";
import { LumeoServerHttp, LumeoServerError } from "../platform/LumeoServerHttp";
import {
  CommunityError, type AuthorPage, type AuthorProfile, type CommunityComment, type CommunityWork, type Feed, type FeedQuery,
  type ModerationQueue, type ReportReason, type WorkDraft,
} from "./CommunityTypes";

/** Everything the Community screens ask the server. One implementation talks to the real server
 *  (NativeCommunityApi); PreviewCommunityApi keeps everything in memory for development and checks. */
export interface CommunityApi {
  me(): Promise<{ author: AuthorProfile | null; moderator: boolean }>;
  saveProfile(input: { penName: string; bio: string; photoUrl: string | null; photoSource: AuthorProfile["photoSource"] }): Promise<AuthorProfile>;
  author(uid: string): Promise<AuthorPage>;
  feed(query: FeedQuery): Promise<Feed>;
  work(id: string): Promise<CommunityWork>;
  mine(): Promise<CommunityWork[]>;
  /** "Ler": the link of a published work whose file is still the approved one. */
  open(id: string): Promise<string>;
  saveWork(draft: WorkDraft): Promise<CommunityWork>;
  submit(id: string): Promise<CommunityWork>;
  withdraw(id: string): Promise<CommunityWork>;
  deleteWork(id: string): Promise<void>;
  like(workId: string, liked: boolean): Promise<{ liked: boolean; likes: number }>;
  comments(workId: string): Promise<CommunityComment[]>;
  comment(workId: string, body: string, kind: "comment" | "suggestion", parentId?: string): Promise<void>;
  deleteComment(id: string): Promise<void>;
  follow(authorUid: string, following: boolean): Promise<void>;
  block(uid: string, blocked: boolean): Promise<void>;
  blocks(): Promise<{ uid: string; penName: string | null }[]>;
  report(targetType: "work" | "comment" | "author", targetId: string, reason: ReportReason, details: string): Promise<void>;
  queue(): Promise<ModerationQueue>;
  review(workId: string, decision: "approve" | "reject", note: string): Promise<void>;
  resolve(reportId: string, action: "dismiss" | "remove" | "suspend", note: string): Promise<void>;
  suspend(uid: string, suspended: boolean, note: string): Promise<void>;
}

interface CommunityPlugin { call(options: { route: string; data: Record<string, unknown> }): Promise<Record<string, unknown>> }
const NativeCommunity = registerPlugin<CommunityPlugin>("LumeoCommunity");

/**
 * The Community server (Edge Function "community"), the same routes and answers on every
 * platform; only how a request travels changes (NativeCommunityApi, HttpCommunityApi). The app
 * carries no key: the address is public and the server checks the Firebase sign-in. Until the
 * server is deployed, every call fails as NOT_FOUND/UNAVAILABLE and the screens say "em breve".
 */
export abstract class ServerCommunityApi implements CommunityApi {
  protected abstract send(route: string, data: Record<string, unknown>): Promise<unknown>;

  protected async call<T>(route: string, data: Record<string, unknown> = {}): Promise<T> {
    try { return await this.send(route, data) as T; }
    catch (error) {
      const code = (error as { code?: unknown })?.code, message = error instanceof Error ? error.message : "";
      throw new CommunityError(typeof code === "string" && /^[A-Z_]{3,40}$/.test(code) ? code : "UNAVAILABLE", message || "UNAVAILABLE");
    }
  }

  public me() { return this.call<{ author: AuthorProfile | null; moderator: boolean }>("/me"); }
  public async saveProfile(input: Parameters<CommunityApi["saveProfile"]>[0]) { return (await this.call<{ author: AuthorProfile }>("/profile/save", input)).author; }
  public author(uid: string) { return this.call<AuthorPage>("/author", { uid }); }
  public feed(query: FeedQuery) { return this.call<Feed>("/feed", { ...query }); }
  public async work(id: string) { return (await this.call<{ work: CommunityWork }>("/work", { id })).work; }
  public async mine() { return (await this.call<{ works: CommunityWork[] }>("/mine")).works; }
  public async open(id: string) { return (await this.call<{ driveUrl: string }>("/work/open", { id })).driveUrl; }
  public async saveWork(draft: WorkDraft) { return (await this.call<{ work: CommunityWork }>("/work/save", { ...draft })).work; }
  public async submit(id: string) { return (await this.call<{ work: CommunityWork }>("/work/submit", { id })).work; }
  public async withdraw(id: string) { return (await this.call<{ work: CommunityWork }>("/work/withdraw", { id })).work; }
  public async deleteWork(id: string) { await this.call("/work/delete", { id }); }
  public like(workId: string, liked: boolean) { return this.call<{ liked: boolean; likes: number }>("/like", { workId, liked }); }
  public async comments(workId: string) { return (await this.call<{ comments: CommunityComment[] }>("/comments", { workId })).comments; }
  public async comment(workId: string, body: string, kind: "comment" | "suggestion", parentId?: string) { await this.call("/comment", { workId, body, kind, ...(parentId ? { parentId } : {}) }); }
  public async deleteComment(id: string) { await this.call("/comment/delete", { id }); }
  public async follow(authorUid: string, following: boolean) { await this.call("/follow", { authorUid, following }); }
  public async block(uid: string, blocked: boolean) { await this.call("/block", { uid, blocked }); }
  public async blocks() { return (await this.call<{ blocked: { uid: string; penName: string | null }[] }>("/blocks")).blocked; }
  public async report(targetType: "work" | "comment" | "author", targetId: string, reason: ReportReason, details: string) { await this.call("/report", { targetType, targetId, reason, details }); }
  public queue() { return this.call<ModerationQueue>("/mod/queue"); }
  public async review(workId: string, decision: "approve" | "reject", note: string) { await this.call("/mod/review", { workId, decision, note }); }
  public async resolve(reportId: string, action: "dismiss" | "remove" | "suspend", note: string) { await this.call("/mod/resolve", { reportId, action, note }); }
  public async suspend(uid: string, suspended: boolean, note: string) { await this.call("/mod/suspend", { uid, suspended, note }); }
}

/** Android: through LumeoCommunityPlugin, which adds the Firebase token natively (LumeoServer.java). */
export class NativeCommunityApi extends ServerCommunityApi {
  public static get available(): boolean { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LumeoCommunity"); }
  protected send(route: string, data: Record<string, unknown>): Promise<unknown> { return NativeCommunity.call({ route, data }); }
}

/** The Lumeo Web: HTTPS with the Firebase ID token of the signed-in account (LumeoServerHttp). */
export class HttpCommunityApi extends ServerCommunityApi {
  public constructor(private readonly server: LumeoServerHttp) { super(); }
  protected send(route: string, data: Record<string, unknown>): Promise<unknown> {
    return this.server.call(`/community${route}`, data).catch((error: unknown) => {
      throw error instanceof LumeoServerError ? Object.assign(new Error(error.message), { code: error.code }) : error;
    });
  }
}

/** Where the Community is not available (a browser build without the server): every call says so. */
export class UnavailableCommunityApi implements CommunityApi {
  private fail(): never { throw new CommunityError("UNAVAILABLE", "NOT_CONFIGURED"); }
  public async me() { return this.fail(); }
  public async saveProfile() { return this.fail(); }
  public async author() { return this.fail(); }
  public async feed() { return this.fail(); }
  public async work() { return this.fail(); }
  public async mine() { return this.fail(); }
  public async open() { return this.fail(); }
  public async saveWork() { return this.fail(); }
  public async submit() { return this.fail(); }
  public async withdraw() { return this.fail(); }
  public async deleteWork() { return this.fail(); }
  public async like() { return this.fail(); }
  public async comments() { return this.fail(); }
  public async comment() { return this.fail(); }
  public async deleteComment() { return this.fail(); }
  public async follow() { return this.fail(); }
  public async block() { return this.fail(); }
  public async blocks() { return this.fail(); }
  public async report() { return this.fail(); }
  public async queue() { return this.fail(); }
  public async review() { return this.fail(); }
  public async resolve() { return this.fail(); }
  public async suspend() { return this.fail(); }
}
