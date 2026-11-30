import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { AuthorDrive, AuthorDriveFailure, DRIVE_FILE_SCOPE, driveImageUrl, parseWorkLink } from "../src/community/AuthorDrive";
import { CommunityError } from "../src/community/CommunityTypes";
import { LumeoCommunity } from "../src/community/LumeoCommunity";
import { PreviewCommunityApi } from "../src/community/PreviewCommunityApi";
import { COMMUNITY_PT } from "../src/i18n/locales/community";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { AUTHENTICATED_NAVIGATION } from "../src/navigation/NavigationItem";
import { LUMEO_PLAY_URL } from "../src/services/ShareLumeo";
import type { StorageAdapter } from "../src/services/StorageService";

/* Comunidade Lumeo in the app: the author's Drive (files and covers never go to Lumeo's servers),
 * the server client, sharing with the official link, and the navigation. docs/COMMUNITY.md. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
class MemoryStorage implements StorageAdapter {
  private readonly values = new Map<string, unknown>();
  public async load<T>(key: string) { return (this.values.get(key) as T | undefined) ?? null; }
  public async save<T>(key: string, value: T) { this.values.set(key, value); }
  public async remove(key: string) { this.values.delete(key); }
}

describe("Comunidade: obras no Google Drive do autor", () => {
  it("só a permissão drive.file (arquivos criados pelo app), pedida só quando o autor exporta", () => {
    assert.equal(DRIVE_FILE_SCOPE, "https://www.googleapis.com/auth/drive.file");
    assert.doesNotMatch(read("src/community/AuthorDrive.ts"), /auth\/drive"|drive\.readonly|supabase|storage\.from/i);
  });

  it("envia o arquivo para a pasta Lumeo do autor e compartilha como leitor com quem tem o link", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fake = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? "GET", body: typeof init.body === "string" ? init.body : undefined });
      if (url.includes("/files?q=")) return new Response(JSON.stringify({ files: [] }));
      if (url.endsWith("/files?fields=id")) return new Response(JSON.stringify({ id: "pasta1" }));
      if (url.includes("uploadType=resumable")) return new Response(null, { status: 200, headers: { location: "https://upload.example/session" } });
      if (url === "https://upload.example/session") return new Response(JSON.stringify({ id: "1AbCdEfGhIjKlMnOp" }));
      if (url.includes("/permissions")) return new Response("{}");
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    const upload = await new AuthorDrive(async () => "token", fake).publish("A-Torre.pdf", "application/pdf", new Uint8Array([1, 2, 3]));
    assert.deepEqual(upload, { fileId: "1AbCdEfGhIjKlMnOp", viewUrl: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view" });
    assert.match(String(calls.find(call => call.url.includes("resumable"))?.body), /"parents":\["pasta1"\]/);
    assert.equal(calls.find(call => call.url.includes("/permissions"))?.body, JSON.stringify({ role: "reader", type: "anyone" }));
    await assert.rejects(new AuthorDrive(async () => { throw new Error("no"); }, fake).publish("x.pdf", "application/pdf", new Uint8Array()), (error: AuthorDriveFailure) => error.code === "DRIVE_DENIED");
  });

  it("links colados: arquivo ou pasta do Drive; qualquer outro é recusado", () => {
    assert.deepEqual(parseWorkLink("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/view?usp=sharing"), { kind: "file", id: "1AbCdEfGhIjKlMnOpQ", url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/view" });
    assert.equal(parseWorkLink("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQ").kind, "folder");
    assert.throws(() => parseWorkLink("https://dropbox.com/s/abc"), AuthorDriveFailure);
    assert.equal(driveImageUrl("abc_DEF-123"), "https://drive.google.com/thumbnail?id=abc_DEF-123&sz=w800");
  });
});

describe("Comunidade: no app", () => {
  it("compartilhar uma obra usa só o link oficial do Lumeo, no fim", () => {
    const community = new LumeoCommunity(new PreviewCommunityApi(), { displayName: null, photoUrl: null }, new MemoryStorage());
    const message = community.shareMessage({ title: "Veja https://golpe.example agora", authorName: "Ana" });
    assert.ok(message.endsWith(LUMEO_PLAY_URL));
    assert.equal(message.split("://").length, 2, "um único link, o da Play");
  });

  it("servidor ainda não publicado: a Comunidade aparece como 'em breve'", () => {
    assert.equal(LumeoCommunity.closed(new CommunityError("UNAVAILABLE", "NETWORK")), true);
    assert.equal(LumeoCommunity.closed(new CommunityError("NOT_FOUND", "SERVER_NOT_CONFIGURED")), true);
    assert.equal(LumeoCommunity.closed(new CommunityError("NOT_FOUND", "WORK")), false);
  });

  it("prévia: rascunho, revisão, aprovação e vínculo com o projeto do Estúdio", async () => {
    const api = new PreviewCommunityApi("ana"), community = new LumeoCommunity(api, { displayName: "Ana", photoUrl: null }, new MemoryStorage());
    await assert.rejects(api.saveWork({ kind: "book", title: "x", synopsis: "", genre: "", language: "pt-BR", coverUrl: null, driveUrl: null, format: null, aiUsage: "none", aiNotes: "" }),
      (error: CommunityError) => error.detail === "PROFILE_REQUIRED");
    await api.saveProfile({ penName: "Ana Lume", bio: "", photoUrl: null, photoSource: "none" });
    const draft = await api.saveWork({ kind: "comic", title: "A Torre", synopsis: "Uma jovem sobe a torre mais alta do reino.", genre: "fantasy", language: "pt-BR",
      coverUrl: "https://drive.google.com/thumbnail?id=x", driveUrl: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/view", format: "cbz", aiUsage: "assisted", aiNotes: "" });
    assert.equal((await api.submit(draft.id)).status, "pending");
    assert.equal((await api.feed({})).works.length, 0, "nada público antes da revisão");
    await api.review(draft.id, "approve", "");
    assert.equal((await api.feed({ kind: "comic" })).works[0]?.aiUsage, "assisted");
    await community.link("projeto-1", draft.id);
    assert.equal(await community.workOf("projeto-1"), draft.id);
  });
});

describe("Comunidade: navegação, idiomas e o que não muda", () => {
  it("menu: Comunidade e uma entrada discreta para o Estúdio, sem mexer em Premium/Compartilhar/Configurações", () => {
    const keys = AUTHENTICATED_NAVIGATION.map(item => item.labelKey);
    assert.ok(keys.includes("community.nav") && keys.includes("community.studioNav"));
    assert.equal(keys.indexOf("drawer.premium") + 1, keys.indexOf("drawer.share"));
    assert.equal(keys.indexOf("drawer.share") + 1, keys.indexOf("ui.settings.title"));
    assert.doesNotMatch(read("src/views/MobileBottomNavigation.ts"), /community|studio/, "a barra inferior fica como está");
  });

  it("todas as chaves da Comunidade existem e estão traduzidas nos 4 idiomas", () => {
    for (const [name, catalog] of Object.entries({ "pt-BR": PT_BR, "pt-PT": PT_PT, "en-US": EN_US, es: ES })) {
      for (const key of Object.keys(COMMUNITY_PT) as (keyof typeof COMMUNITY_PT)[]) assert.ok(catalog[key]?.trim(), `${name} sem ${key}`);
    }
    assert.notEqual(EN_US["community.subtitle"], PT_BR["community.subtitle"]);
    assert.notEqual(PT_PT["community.subtitle"], PT_BR["community.subtitle"]);
    assert.notEqual(ES["community.subtitle"], PT_BR["community.subtitle"]);
  });

  it("sem anúncios novos, sem mudança de monetização e sem chaves no app", () => {
    const config = read("src/monetization/MonetizationConfig.ts");
    assert.doesNotMatch(config, /community|my-works|studio/);
    const app = [read("src/community/CommunityApi.ts"), read("src/community/LumeoCommunity.ts"), read("android/app/src/main/java/com/lumeo/reader/LumeoCommunityPlugin.java")].join("\n");
    assert.doesNotMatch(app, /service_role|sb_secret|apikey|SUPABASE_.*KEY/i);
    assert.match(read("android/app/src/main/java/com/lumeo/reader/MainActivity.java"), /registerPlugin\(LumeoCommunityPlugin\.class\)/);
  });
});
