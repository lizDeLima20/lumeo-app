import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { STUDIO_PT } from "../src/i18n/locales/studio";
import type { StorageAdapter } from "../src/services/StorageService";
import { AiConnectionService } from "../src/studio/ai/AiConnectionService";
import { AiConnectionStore } from "../src/studio/ai/AiConnectionStore";
import { AiError } from "../src/studio/ai/AiTypes";
import { AnthropicProvider } from "../src/studio/ai/providers/AnthropicProvider";
import { OpenAiProvider } from "../src/studio/ai/providers/OpenAiProvider";
import { StudioAssistant } from "../src/studio/ai/StudioAssistant";
import { BookProject, countWords } from "../src/studio/domain/BookProject";
import { ComicPageLayout, ComicProject } from "../src/studio/domain/ComicProject";
import { StudioProjectRepository } from "../src/studio/persistence/StudioProjectRepository";

/* Estúdio Lumeo: the HQ and book editors' model, their storage (apart from the library's) and the
 * AI connection (Claude or OpenAI with the person's own key). docs/STUDIO.md describes it. */
class MemoryStorage implements StorageAdapter {
  public readonly values = new Map<string, string>();
  public async load<T>(key: string): Promise<T | null> { const value = this.values.get(key); return value === undefined ? null : JSON.parse(value) as T; }
  public async save<T>(key: string, value: T): Promise<void> { this.values.set(key, JSON.stringify(value)); }
  public async remove(key: string): Promise<void> { this.values.delete(key); }
}

type Call = { url: string; init: RequestInit };
function fakeFetch(status: number, body: unknown, calls: Call[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
}

describe("Estúdio: livros", () => {
  it("um livro tem sempre um capítulo e conta as palavras", () => {
    const book = BookProject.create("Meu livro");
    assert.equal(book.chapters.length, 1);
    assert.equal(book.isBlank(), true);
    book.editChapter(book.chapterAt(0).id, { title: "Início", body: "Era uma vez uma leitora." });
    assert.equal(book.wordCount, 5);
    assert.equal(countWords("  "), 0);
    const second = book.addChapter();
    book.removeChapter(second.id);
    book.removeChapter(book.chapterAt(0).id);
    assert.equal(book.chapters.length, 1, "o último capítulo é esvaziado, nunca removido");
    assert.equal(book.isBlank(), true);
  });

  it("o texto da IA entra no fim do capítulo como novo parágrafo", () => {
    const book = BookProject.create("x"), id = book.chapterAt(0).id;
    book.editChapter(id, { body: "Primeiro.  " });
    book.appendToChapter(id, "  Segundo.");
    assert.equal(book.chapterAt(0).body, "Primeiro.\n\nSegundo.");
  });
});

describe("Estúdio: HQs", () => {
  it("cada página tem os quadros do seu layout e um layout menor guarda os quadros preenchidos", () => {
    const comic = ComicProject.create("Minha HQ"), page = comic.pageAt(0);
    assert.equal(page.panels.length, ComicPageLayout.THREE_ROWS.panelCount);
    comic.changeLayout(page.id, ComicPageLayout.GRID);
    assert.equal(page.panels.length, 4);
    const last = page.panels[3]!; last.description = "A heroína no telhado";
    comic.changeLayout(page.id, ComicPageLayout.SINGLE);
    assert.deepEqual(page.panels.map(panel => panel.description), ["A heroína no telhado"]);
  });

  it("o roteiro da IA é lido mesmo com texto em volta e vira quadros e balões", () => {
    const reply = 'Claro!\n```json\n{"panels":[{"description":"Cidade à noite","balloons":[{"kind":"caption","speaker":"x","text":"Ano 2099."}]},{"description":"Ana corre","balloons":[{"kind":"grito","speaker":"Ana","text":"Espera!"}]}]}\n```';
    const script = StudioAssistant.parseScript(reply, 3);
    assert.equal(script.length, 2);
    assert.deepEqual(script[0]?.balloons[0], { kind: "caption", speaker: "", body: "Ano 2099." });
    assert.equal(script[1]?.balloons[0]?.kind, "speech", "um tipo desconhecido vira fala");
    const comic = ComicProject.create("x"), page = comic.pageAt(0);
    comic.applyScript(page.id, script);
    assert.equal(page.panels[1]?.balloons[0]?.body, "Espera!");
    assert.deepEqual(StudioAssistant.parseScript("sem json", 2), [{ description: "sem json", balloons: [] }]);
  });
});

describe("Estúdio: projetos guardados à parte da biblioteca", () => {
  it("salva, lista do mais recente, reabre e exclui", async () => {
    const storage = new MemoryStorage(), repository = new StudioProjectRepository(storage);
    const book = await repository.create("book", "Livro"), comic = await repository.create("comic", "HQ");
    await new Promise(resolve => setTimeout(resolve, 5));
    comic.rename("HQ nova"); await repository.save(comic);
    assert.deepEqual((await repository.list()).map(entry => entry.title), ["HQ nova", "Livro"]);
    const again = await repository.get(comic.id);
    assert.ok(again instanceof ComicProject);
    assert.equal(again.title, "HQ nova");
    await repository.delete(book.id);
    assert.deepEqual((await repository.list()).map(entry => entry.id), [comic.id]);
    assert.equal(await repository.get(book.id), null);
    assert.ok([...storage.values.keys()].every(key => key === "index" || key.startsWith("project:")));
  });

  it("um registro estragado não derruba o Estúdio", async () => {
    const storage = new MemoryStorage(); storage.values.set("project:x", JSON.stringify({ schema: 9 }));
    assert.equal(await new StudioProjectRepository(storage).get("x"), null);
  });

  it("projetos e chave ficam no namespace da conta: outra conta não vê e a exclusão de conta apaga", () => {
    const studio = readFileSync(new URL("../src/studio/LumeoStudio.ts", import.meta.url), "utf8");
    assert.match(studio, /new StorageService\(`\$\{owner\}:studio`\)/);
    assert.match(studio, /new StorageService\(`\$\{owner\}:studio-ai`\)/);
    // cleanAccountBrowserData erases every "lumeo:<account>:" key: lumeo:<account>:studio… included.
    assert.match(readFileSync(new URL("../src/services/AccountDeletion.ts", import.meta.url), "utf8"), /const prefix = `lumeo:\$\{namespace\}:`;/);
    assert.match(readFileSync(new URL("../src/core/App.ts", import.meta.url), "utf8"), /new LumeoStudio\(owner\)/);
  });
});

describe("Estúdio: IA (Claude e OpenAI)", () => {
  it("Claude: Messages API com a chave da pessoa e o cabeçalho de acesso pelo navegador", async () => {
    const calls: Call[] = [];
    const reply = await new AnthropicProvider("sk-ant-test", "claude-opus-5-5", fakeFetch(200, { content: [{ type: "text", text: "Olá" }] }, calls))
      .complete({ system: "s", messages: [{ role: "user", content: "oi" }] });
    assert.equal(reply.text, "Olá");
    assert.equal(calls[0]?.url, "https://api.anthropic.com/v1/messages");
    const headers = calls[0]?.init.headers as Record<string, string>;
    assert.equal(headers["x-api-key"], "sk-ant-test");
    assert.equal(headers["anthropic-version"], "2023-06-01");
    assert.equal(headers["anthropic-dangerous-direct-browser-access"], "true");
    const body = JSON.parse(String(calls[0]?.init.body));
    assert.equal(body.system, "s"); assert.equal(body.model, "claude-opus-5-5");
  });

  it("OpenAI: Chat Completions com Bearer e a instrução como mensagem de sistema", async () => {
    const calls: Call[] = [];
    const reply = await new OpenAiProvider("sk-test", "gpt-5", fakeFetch(200, { choices: [{ message: { content: "Hola" } }] }, calls))
      .complete({ system: "s", messages: [{ role: "user", content: "oi" }] });
    assert.equal(reply.text, "Hola");
    assert.equal(calls[0]?.url, "https://api.openai.com/v1/chat/completions");
    assert.equal((calls[0]?.init.headers as Record<string, string>).authorization, "Bearer sk-test");
    assert.equal(JSON.parse(String(calls[0]?.init.body)).messages[0].role, "system");
  });

  it("erros do provedor viram mensagens claras", async () => {
    const fail = (status: number) => new OpenAiProvider("sk-x", "gpt-5", fakeFetch(status, {})).complete({ system: "", messages: [] }).catch((error: AiError) => error.code);
    assert.equal(await fail(401), "INVALID_KEY");
    assert.equal(await fail(429), "RATE_LIMITED");
    assert.equal(await fail(500), "PROVIDER");
    const offline = new AnthropicProvider("sk-ant-x", "m", (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch);
    assert.equal(await offline.complete({ system: "", messages: [] }).catch((error: AiError) => error.code), "NETWORK");
  });

  it("sem IA conectada o assistente diz NOT_CONNECTED; uma chave sem o prefixo nem é testada", async () => {
    const service = new AiConnectionService(new AiConnectionStore(new MemoryStorage()));
    await assert.rejects(service.provider(), (error: AiError) => error.code === "NOT_CONNECTED");
    await assert.rejects(service.connectWithKey("anthropic", "  ", ""), (error: AiError) => error.code === "MISSING_KEY");
    await assert.rejects(service.connectWithKey("anthropic", "sk-proj-123", ""), (error: AiError) => error.code === "INVALID_KEY");
    assert.equal(await service.current(), null, "nada é salvo quando a chave falha");
  });
});

describe("Estúdio: idiomas e entrada no Início", () => {
  it("todas as chaves do Estúdio existem e estão traduzidas nos 4 idiomas", () => {
    const keys = Object.keys(STUDIO_PT) as (keyof typeof STUDIO_PT)[];
    for (const [name, catalog] of Object.entries({ "pt-BR": PT_BR, "pt-PT": PT_PT, "en-US": EN_US, es: ES })) {
      for (const key of keys) assert.ok(catalog[key]?.trim(), `${name} sem ${key}`);
    }
    assert.notEqual(EN_US["studio.hub.subtitle"], PT_BR["studio.hub.subtitle"]);
    assert.notEqual(ES["studio.hub.subtitle"], PT_BR["studio.hub.subtitle"]);
    assert.notEqual(PT_PT["studio.hub.subtitle"], PT_BR["studio.hub.subtitle"]);
  });

  it("o Início ganha o cartão do Estúdio sem mudar o que já estava lá", () => {
    const home = readFileSync(new URL("../src/views/HomeView.ts", import.meta.url), "utf8");
    assert.match(home, /if \(this\.studio\) section\.append\(this\.studioCard\(this\.studio\)\)/);
    assert.match(home, /section\.append\(copy, stage, actions\)/);
  });
});
