import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { AuthorDriveWorkspace, DriveWorkspaceError } from "../src/drive/AuthorDriveWorkspace";
import type { DriveTokenSource } from "../src/drive/DriveAccounts";
import type { StorageAdapter } from "../src/services/StorageService";
import { BookProject } from "../src/studio/domain/BookProject";
import { MemoryStudioImageStore } from "../src/studio/media/StudioImageStore";
import { StudioProjectRepository } from "../src/studio/persistence/StudioProjectRepository";
import { StudioDriveSync, type SyncableStudio } from "../src/studio/sync/StudioDriveSync";
import { createElement, migrateProject } from "../src/studio/visual/VisualDocument";
import { VisualStore } from "../src/studio/visual/VisualStore";
import { FakeDrive } from "./support/FakeDrive";
import { DriveConnectionStore } from "../src/drive/DriveAccounts";
import { DriveConnectionService } from "../src/drive/DriveConnectionService";
import { StudioCloud, StudioCloudFailure } from "../src/studio/sync/StudioCloud";

/* Step 7: "Projetos privados" — a project started on the computer continues on the phone, through the
 * author's own Drive. Two devices, one simulated Drive. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
class Memory implements StorageAdapter {
  private readonly values = new Map<string, unknown>();
  public async load<T>(key: string) { return (this.values.get(key) as T | undefined) ?? null; }
  public async save<T>(key: string, value: T) { this.values.set(key, JSON.parse(JSON.stringify(value))); }
  public async remove(key: string) { this.values.delete(key); }
}
const ACCOUNT = "autor@gmail.com";
const tokens: DriveTokenSource = { token: async () => "token-1", revoke: async () => undefined };

class Device implements SyncableStudio {
  public readonly storage = new Memory();
  public readonly projects = new StudioProjectRepository(this.storage);
  public readonly visual = new VisualStore(this.storage);
  public readonly images = new MemoryStudioImageStore();
  public readonly sync = new StudioDriveSync(this, this.storage, { copyTitle: title => `${title} (outro aparelho)` });
  public constructor(private readonly drive: FakeDrive, private readonly fetcher: typeof fetch = drive.fetch) {}
  public async delete(id: string): Promise<void> { await this.projects.delete(id); await this.visual.remove(id); }
  public run() { return this.sync.sync(new AuthorDriveWorkspace(tokens, ACCOUNT, this.fetcher, async () => undefined), ACCOUNT); }
  public async book(title: string, body: string, image?: Uint8Array): Promise<BookProject> {
    const project = BookProject.create(title);
    project.editChapter(project.chapters[0]!.id, { title: "Capítulo 1", body });
    if (image) project.setCover({ imageId: await this.images.put(new Blob([image as BlobPart], { type: "image/png" }), 800, 1200) });
    await this.projects.save(project);
    return project;
  }
  public async edit(id: string, body: string): Promise<void> {
    const project = await this.projects.get(id) as BookProject;
    await new Promise(resolve => setTimeout(resolve, 2));
    project.editChapter(project.chapters[0]!.id, { body });
    await this.projects.save(project);
  }
  public async body(id: string): Promise<string> { return ((await this.projects.get(id)) as BookProject).chapters[0]!.body; }
}
const art = (seed: number) => Uint8Array.from({ length: 2048 }, (_, index) => (index * seed) % 251);
const role = (drive: FakeDrive, value: string) => [...drive.files.values()].filter(file => file.appProperties.lumeoRole === value && !file.trashed);

describe("Estúdio: projetos privados no Drive do autor", () => {
  it("começa no computador e continua no celular: projeto, páginas e imagens", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    const project = await pc.book("A travessia", "Era uma vez um barco.", art(3));
    const visual = migrateProject(project, { untitled: "Sem título" });
    visual.cover.elements.push(createElement("text"));
    await pc.visual.save(visual);

    assert.deepEqual(await pc.run(), { pushed: 1, pulled: 0, copies: 0, trashed: 0, detached: 0, failed: 0 });
    const folder = role(drive, "project")[0]!;
    assert.equal(drive.files.get(folder.parents[0]!)!.name, "Projetos privados");
    assert.match(folder.name, /^A travessia \[[0-9a-f]{8}\]\.lumeo$/);
    assert.equal(role(drive, "projectData").length, 1);
    assert.equal(role(drive, "projectImage").length, 1);
    // Only the publication folders (Meus Livros, Minhas HQs) are public; nothing under "Projetos privados" or the root.
    const publicFolders = new Set(["publicBooks", "publicComics"]);
    assert.ok([...drive.files.values()].every(file => !file.shared || publicFolders.has(file.appProperties.lumeoRole ?? "")), "nada de projeto privado é compartilhado");
    assert.equal(drive.files.get(folder.parents[0]!)!.shared, false);

    assert.deepEqual(await phone.run(), { pushed: 0, pulled: 1, copies: 0, trashed: 0, detached: 0, failed: 0 });
    const there = await phone.projects.get(project.id);
    assert.deepEqual(there!.toRecord(), (await pc.projects.get(project.id))!.toRecord());
    assert.deepEqual(await phone.visual.find(project.id), await pc.visual.find(project.id));
    const image = await phone.images.get(project.cover.imageId!);
    assert.deepEqual(new Uint8Array(await image!.blob.arrayBuffer()), art(3));
    assert.equal(image!.width, 800);

    // Nothing changed: nothing is sent or read again.
    const before = drive.calls.length;
    assert.deepEqual(await pc.run(), { pushed: 0, pulled: 0, copies: 0, trashed: 0, detached: 0, failed: 0 });
    assert.deepEqual(await phone.run(), { pushed: 0, pulled: 0, copies: 0, trashed: 0, detached: 0, failed: 0 });
    assert.ok(drive.calls.slice(before).every(call => !call.includes("/upload/")), "sem uploads quando nada mudou");
  });

  it("editado em um aparelho só: a edição chega ao outro, e as imagens não são enviadas de novo", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    const project = await pc.book("Contos", "Primeira versão.", art(5));
    await pc.run(); await phone.run();
    await phone.edit(project.id, "Escrito no ônibus.");
    assert.equal((await phone.run()).pushed, 1);
    assert.equal((await pc.run()).pulled, 1);
    assert.equal(await pc.body(project.id), "Escrito no ônibus.");
    await pc.edit(project.id, "Revisado em casa.");
    await pc.run(); await phone.run();
    assert.equal(await phone.body(project.id), "Revisado em casa.");
    assert.equal(role(drive, "projectImage").length, 1, "a capa foi enviada uma vez");
    assert.equal(role(drive, "projectData").length, 1, "projeto.json substituído no lugar");
  });

  it("editado nos dois aparelhos: nada se perde — o outro lado vira uma cópia com ids próprios", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    const project = await pc.book("Diário", "Comum.", art(7));
    await pc.run(); await phone.run();
    await phone.edit(project.id, "Versão do celular.");
    await pc.edit(project.id, "Versão do computador.");
    await phone.run();
    const report = await pc.run();
    assert.equal(report.copies, 1);
    assert.equal(await pc.body(project.id), "Versão do computador.");
    const copy = (await pc.projects.list()).find(item => item.id !== project.id)!;
    assert.equal(copy.title, "Diário (outro aparelho)");
    const copied = await pc.projects.get(copy.id) as BookProject;
    assert.equal(copied.chapters[0]!.body, "Versão do celular.");
    assert.notEqual(copied.cover.imageId, project.cover.imageId, "apagar a cópia nunca apaga a imagem do original");
    assert.deepEqual(new Uint8Array(await (await pc.images.get(copied.cover.imageId!))!.blob.arrayBuffer()), art(7));

    await phone.run();
    assert.equal(await phone.body(project.id), "Versão do computador.");
    assert.equal((await phone.projects.list()).length, 2, "a cópia também chega ao celular");
  });

  it("os dois lados iguais sem histórico (estado perdido): só registra, sem cópia", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    const project = await pc.book("Gêmeos", "Mesmo texto.");
    await pc.run(); await phone.run();
    await pc.storage.remove(`driveSync:${ACCOUNT}`);
    const report = await pc.run();
    assert.equal(report.copies, 0);
    assert.equal((await pc.projects.list()).length, 1);
    assert.equal(await pc.body(project.id), "Mesmo texto.");
  });

  it("apagado aqui: vai para a lixeira do Drive; no outro aparelho fica guardado e só volta se for editado", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    const project = await pc.book("Rascunho", "Texto.", art(9));
    await pc.run(); await phone.run();
    await pc.delete(project.id);
    assert.equal((await pc.run()).trashed, 1);
    assert.equal(role(drive, "projectData").length, 0);
    assert.ok([...drive.files.values()].filter(file => file.appProperties.lumeoRole === "project").every(file => file.trashed), "a pasta do projeto também");

    assert.equal((await phone.run()).detached, 1);
    assert.equal(await phone.body(project.id), "Texto.", "nunca apagado automaticamente");
    assert.equal((await phone.run()).pushed, 0, "não volta sozinho");
    await phone.edit(project.id, "Continuei.");
    assert.equal((await phone.run()).pushed, 1);
    assert.equal((await pc.run()).pulled, 1);
  });

  it("projeto em branco não é enviado; arquivo do Drive estranho é recusado sem atrapalhar os outros", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    await pc.projects.save(BookProject.create("Vazio"));
    const good = await pc.book("Bom", "Texto.");
    assert.equal((await pc.run()).pushed, 1);
    const data = role(drive, "projectData")[0]!;
    const folder = data.parents[0]!;
    drive.seed({ name: "projeto.json", mimeType: "application/json", parents: [folder], appProperties: { lumeoRole: "projectData", lumeoProjectId: "outro-id" },
      bytes: new TextEncoder().encode(JSON.stringify({ format: "lumeo-studio-project", schema: 1, project: { schema: 1, id: "id-diferente", kind: "book" }, images: [] })) });
    drive.seed({ name: "projeto.json", mimeType: "application/json", parents: [folder], appProperties: { lumeoRole: "projectData", lumeoProjectId: "lixo" }, bytes: new TextEncoder().encode("{não é json") });
    const report = await phone.run();
    assert.equal(report.pulled, 1); assert.equal(report.failed, 2);
    assert.deepEqual((await phone.projects.list()).map(item => item.id), [good.id]);
  });

  it("imagem com tipo perigoso no projeto.json não é gravada", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    const project = await pc.book("Capa", "Texto.", art(2));
    await pc.run();
    const data = role(drive, "projectData")[0]!;
    const bundle = JSON.parse(new TextDecoder().decode(data.bytes!));
    bundle.images[0].type = "text/html"; data.bytes = new TextEncoder().encode(JSON.stringify(bundle)); data.version++;
    await phone.run();
    assert.equal(await phone.images.get(project.cover.imageId!), null);
  });

  it("sem autorização no Drive: para tudo com o erro, sem perder nada local", async () => {
    const drive = new FakeDrive(), pc = new Device(drive);
    await pc.book("Livro", "Texto.");
    drive.validTokens.clear();
    await assert.rejects(pc.run(), (error: unknown) => error instanceof DriveWorkspaceError && error.code === "DRIVE_REAUTHORIZE");
    assert.equal((await pc.projects.list()).length, 1);
  });

  it("escrito por outro aparelho entre a listagem e o envio: vira cópia, nunca sobrescreve às cegas", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    const project = await pc.book("Corrida", "Base.");
    await pc.run(); await phone.run();
    await pc.edit(project.id, "Do computador.");
    let listed = false;
    const racing = (async (input: string, init?: RequestInit) => {
      const response = await drive.fetch(input, init);
      if (!listed && String(input).includes("projectData")) { listed = true; role(drive, "projectData")[0]!.version++; }
      return response;
    }) as unknown as typeof fetch;
    const result = await pc.sync.sync(new AuthorDriveWorkspace(tokens, ACCOUNT, racing, async () => undefined), ACCOUNT);
    assert.equal(result.copies, 1);
    assert.equal(await pc.body(project.id), "Do computador.");
  });

  it("muitos projetos: a lista do Drive vem página por página", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), phone = new Device(drive);
    for (let index = 0; index < 130; index++) await pc.book(`Livro ${index}`, `Texto ${index}.`);
    assert.equal((await pc.run()).pushed, 130);
    assert.equal((await phone.run()).pulled, 130);
    assert.ok(drive.calls.filter(call => call === "GET /drive/v3/files").length > 2);
  });

  it("no Estúdio: sincroniza sozinho só com conta já conectada; o seletor de contas só abre quando o autor pede", async () => {
    const drive = new FakeDrive(), pc = new Device(drive), log: string[] = [];
    const picker: DriveTokenSource = { token: async (account, options = {}) => { log.push(options.choose ? "picker" : String(account)); return "token-1"; }, revoke: async () => undefined };
    const connections = new DriveConnectionService(new DriveConnectionStore(new Memory()), picker, drive.fetch);
    const cloud = new StudioCloud(pc.sync, connections);
    await pc.book("Livro", "Texto.");
    assert.equal(await cloud.account(), null);
    assert.equal(await cloud.sync(false), null);
    assert.deepEqual(log, [], "nada de seletor sem o autor pedir");
    const report = await cloud.sync(true);
    assert.equal(report!.account, "autor@gmail.com"); assert.equal(report!.pushed, 1);
    assert.equal(log[0], "picker");
    assert.equal(await cloud.account(), "autor@gmail.com");
    assert.equal((await cloud.sync(false))!.pushed, 0);
    drive.validTokens.clear();
    await assert.rejects(cloud.sync(false), (error: unknown) => error instanceof StudioCloudFailure && error.code === "REAUTHORIZE");
    drive.validTokens.add("token-1"); drive.quota = { limit: 10, usage: 10 };
    await pc.edit((await pc.projects.list())[0]!.id, "Mais texto.");
    await assert.rejects(cloud.sync(false), (error: unknown) => error instanceof StudioCloudFailure && error.code === "FULL");
    assert.equal(StudioCloud.failure(new Error("x")).code, "FAILED");
  });

  it("documentado, só drive.file e sem nada no Supabase", () => {
    const source = read("src/studio/sync/StudioDriveSync.ts");
    assert.doesNotMatch(source, /import .*(supabase|LumeoServer|Community)|"anyone"|share\(/i);
    assert.match(source, /visibility: "private"/);
    const view = read("src/views/studio/StudioView.ts");
    assert.match(view, /cloud\.sync\(connect\)/);
    assert.match(read("src/core/App.ts"), /new StudioCloud\(this\.studio\(\)\.drive, connections\)/);
  });
});
