import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { AuthorDrive, AuthorDriveFailure } from "../src/community/AuthorDrive";
import { AuthorDriveWorkspace, DriveWorkspaceError, FEED_FOLDER_NAMES } from "../src/drive/AuthorDriveWorkspace";
import { DRIVE_FILE_SCOPE, DriveConnectionStore, type DriveTokenSource } from "../src/drive/DriveAccounts";
import { DriveConnectionService } from "../src/drive/DriveConnectionService";
import type { StorageAdapter } from "../src/services/StorageService";
import { FakeDrive } from "./support/FakeDrive";

/* Step 3: "Lumeo — Meu Feed" in the author's own Google Drive (drive.file), several Drive accounts on
 * one author profile, space, expired authorization and limits. Google Drive is simulated. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
class Memory implements StorageAdapter {
  private readonly values = new Map<string, unknown>();
  public async load<T>(key: string) { return (this.values.get(key) as T | undefined) ?? null; }
  public async save<T>(key: string, value: T) { this.values.set(key, JSON.parse(JSON.stringify(value))); }
  public async remove(key: string) { this.values.delete(key); }
}
const tokens = (drive: FakeDrive, log: string[] = []): DriveTokenSource => ({
  token: async (account, options = {}) => { log.push(`${account ?? "picker"}${options.choose ? ":choose" : ""}${options.refresh ? ":refresh" : ""}`); return "token-1"; },
  revoke: async account => { log.push(`revoke:${account}`); drive.validTokens.delete("token-1"); },
});
const noWait = async () => undefined;
const bytes = (text: string) => new TextEncoder().encode(text);

describe("Lumeo — Meu Feed no Drive do autor", () => {
  it("cria a estrutura uma vez e a reencontra pelos marcadores, mesmo renomeada ou movida", async () => {
    const drive = new FakeDrive();
    const first = await new AuthorDriveWorkspace(tokens(drive), "autor@gmail.com", drive.fetch, noWait).feed();
    const names = [...drive.files.values()].map(file => file.name).sort();
    assert.deepEqual(names, Object.values(FEED_FOLDER_NAMES).sort());
    drive.files.get(first.feedRoot)!.name = "Minhas coisas"; // renamed by the author
    const again = await new AuthorDriveWorkspace(tokens(drive), "autor@gmail.com", drive.fetch, noWait).feed();
    assert.deepEqual(again, first);
    assert.equal(drive.files.size, 4, "nenhuma pasta duplicada");
  });

  it("a pasta 'Lumeo' da primeira versão é adotada como raiz; com duas raízes vale a mais antiga", async () => {
    const drive = new FakeDrive();
    const old = drive.seed({ name: "Lumeo", mimeType: "application/vnd.google-apps.folder" });
    const feed = await new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, noWait).feed();
    assert.equal(feed.feedRoot, old.id);
    assert.equal(drive.files.get(old.id)!.name, FEED_FOLDER_NAMES.feedRoot);
    const other = new FakeDrive();
    const older = other.seed({ name: "x", mimeType: "application/vnd.google-apps.folder", appProperties: { lumeoRole: "feedRoot" } });
    other.seed({ name: "y", mimeType: "application/vnd.google-apps.folder", appProperties: { lumeoRole: "feedRoot" } });
    assert.equal((await new AuthorDriveWorkspace(tokens(other), "a@b.co", other.fetch, noWait).feed()).feedRoot, older.id);
  });

  it("publicar: vai para Minhas HQs, público só o arquivo; o mesmo conteúdo não sobe duas vezes; republicar mantém o id", async () => {
    const drive = new FakeDrive(), workspace = new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, noWait);
    const feed = await workspace.feed();
    const first = await workspace.publish("A-Torre.cbz", "application/vnd.comicbook+zip", bytes("v1"), { visibility: "public", folder: "publicComics", labels: { lumeoRole: "workFile" } });
    const file = drive.files.get(first.id)!;
    assert.deepEqual(file.parents, [feed.publicComics]);
    assert.equal(file.shared, true);
    assert.equal([...drive.files.values()].filter(value => value.shared).length, 1, "pastas e projetos nunca são compartilhados");
    const same = await workspace.publish("A-Torre.cbz", "application/vnd.comicbook+zip", bytes("v1"), { visibility: "public", folder: "publicComics" });
    assert.equal(same.id, first.id, "mesmo conteúdo: reaproveitado");
    const updated = await workspace.publish("A-Torre.cbz", "application/vnd.comicbook+zip", bytes("versão 2"), { visibility: "public", folder: "publicComics", replaceFileId: first.id });
    assert.equal(updated.id, first.id, "o link não muda");
    assert.notEqual(updated.version, first.version, "a versão muda: a moderação percebe");
    assert.notEqual(updated.md5, first.md5);
    const secret = await workspace.publish("projeto.json", "application/json", bytes("{}"), { visibility: "private", folder: "privateProjects" });
    assert.equal(drive.files.get(secret.id)!.shared, false);
  });

  it("espaço: recusa antes de enviar quando não cabe; sem espaço no meio do envio também é 'cheio'", async () => {
    const drive = new FakeDrive(); drive.quota = { limit: 1000, usage: 995 };
    const workspace = new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, noWait);
    await assert.rejects(workspace.publish("x.pdf", "application/pdf", bytes("0123456789"), { visibility: "public", folder: "publicBooks" }), (error: DriveWorkspaceError) => error.code === "DRIVE_FULL");
    assert.equal(drive.calls.filter(call => call.includes("/upload/")).length, 0, "nada foi enviado");
    const unlimited = new FakeDrive(); unlimited.quota = { limit: null, usage: 10 ** 12 };
    assert.equal((await new AuthorDriveWorkspace(tokens(unlimited), "a@b.co", unlimited.fetch, noWait).about()).quota.limit, null);
  });

  it("autorização vencida: renova o token uma vez; se continuar recusando, pede reconexão", async () => {
    const drive = new FakeDrive(), log: string[] = [];
    drive.failures.push({ status: 401, reason: "authError" });
    await new AuthorDriveWorkspace(tokens(drive, log), "a@b.co", drive.fetch, noWait).about();
    assert.deepEqual(log, ["a@b.co", "a@b.co:refresh"]);
    drive.failures.push({ status: 401, reason: "authError" }, { status: 401, reason: "authError" });
    await assert.rejects(new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, noWait).about(), (error: DriveWorkspaceError) => error.code === "DRIVE_REAUTHORIZE");
  });

  it("limites do Google: espera e tenta de novo (até 5); limite de download e arquivo abusivo têm códigos próprios", async () => {
    const drive = new FakeDrive(), waits: number[] = [];
    drive.failures.push({ status: 429, reason: "rateLimitExceeded" }, { status: 503, reason: "backendError" });
    await new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, async ms => { waits.push(ms); }).about();
    assert.equal(waits.length, 2); assert.ok(waits[1]! >= 2000, "espera exponencial");
    drive.failures.push(...Array.from({ length: 5 }, () => ({ status: 429, reason: "userRateLimitExceeded" })));
    await assert.rejects(new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, noWait).about(), (error: DriveWorkspaceError) => error.code === "DRIVE_RATE_LIMITED");
    drive.failures.push({ status: 403, reason: "downloadQuotaExceeded" });
    await assert.rejects(new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, noWait).about(), (error: DriveWorkspaceError) => error.code === "DRIVE_DOWNLOAD_LIMIT");
    drive.failures.push({ status: 403, reason: "cannotDownloadAbusiveFile" });
    await assert.rejects(new AuthorDriveWorkspace(tokens(drive), "a@b.co", drive.fetch, noWait).about(), (error: DriveWorkspaceError) => error.code === "DRIVE_ABUSIVE_FILE");
  });
});

describe("Várias contas do Drive no mesmo perfil, sem mexer no login do Lumeo", () => {
  it("conectar (seletor de contas), padrão, espaço, desconectar", async () => {
    const drive = new FakeDrive(), log: string[] = [];
    const service = new DriveConnectionService(new DriveConnectionStore(new Memory()), tokens(drive, log), drive.fetch);
    const first = await service.connect();
    assert.equal(log[0], "picker:choose");
    assert.equal(first.email, "autor@gmail.com"); assert.equal(first.isDefault, true); assert.ok(first.feedRootId);
    drive.user = { emailAddress: "outra@gmail.com", permissionId: "perm-2" };
    const second = await service.connect();
    assert.equal(second.isDefault, false);
    assert.equal((await service.all()).length, 2);
    await service.makeDefault(second.id);
    assert.equal((await service.defaultWorkspace())?.connection.email, "outra@gmail.com");
    drive.user = { emailAddress: "outra@gmail.com", permissionId: "perm-2" };
    assert.equal((await service.connect()).id, second.id, "a mesma conta não entra duas vezes");
    await service.disconnect(second);
    assert.deepEqual((await service.all()).map(item => [item.email, item.isDefault]), [["autor@gmail.com", true]]);
    assert.ok(log.includes("revoke:outra@gmail.com"));
  });

  it("autorização perdida marca a conta para reconectar; Drive cheio marca 'cheio'", async () => {
    const drive = new FakeDrive(), service = new DriveConnectionService(new DriveConnectionStore(new Memory()), tokens(drive), drive.fetch);
    const connection = await service.connect();
    drive.quota = { limit: 100, usage: 100 };
    assert.equal((await service.refresh(connection)).status, "full");
    drive.validTokens.clear();
    assert.equal((await service.refresh(connection)).status, "reauthorize");
  });

  it("AuthorDrive: primeira publicação pede a conta; link colado (não criado pelo Lumeo) vira arquivo novo", async () => {
    const drive = new FakeDrive(), service = new DriveConnectionService(new DriveConnectionStore(new Memory()), tokens(drive), drive.fetch);
    const author = new AuthorDrive(service);
    const cover = await author.publish("capa.jpg", "image/jpeg", bytes("capa"), { folder: "publicBooks", role: "workCover" });
    assert.equal((await service.all()).length, 1);
    const pasted = await author.publish("livro.epub", "application/epub+zip", bytes("livro"), { folder: "publicBooks", role: "workFile", replaceFileId: "1PastedByHandNotOurs" });
    assert.notEqual(pasted.fileId, "1PastedByHandNotOurs");
    assert.ok(cover.fileId && pasted.version);
    drive.quota = { limit: 1, usage: 1 };
    await assert.rejects(author.publish("grande.pdf", "application/pdf", bytes("x".repeat(100)), { folder: "publicBooks", role: "workFile" }), (error: AuthorDriveFailure) => error.code === "DRIVE_FULL");
  });

  it("permissão mínima drive.file; a conta do Drive é separada do login; o plugin aceita escolher a conta", () => {
    assert.equal(DRIVE_FILE_SCOPE, "https://www.googleapis.com/auth/drive.file");
    assert.doesNotMatch(read("src/drive/AuthorDriveWorkspace.ts") + read("src/drive/DriveAccounts.ts"), /auth\/drive"|drive\.readonly|FirebaseAccount/);
    const plugin = read("android/app/src/main/java/com/lumeo/reader/GoogleDriveAuthorizationPlugin.java");
    assert.match(plugin, /if \(account != null\) builder\.setAccount\(new Account\(account, "com\.google"\)\);/);
    assert.match(plugin, /String scope = call\.getString\("scope", "https:\/\/www\.googleapis\.com\/auth\/drive\.readonly"\);/, "o pedido padrão de antes não mudou");
  });
});
