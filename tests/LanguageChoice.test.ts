import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { I18nManager, LocaleFormatter, LocaleRepository, TranslationDictionary } from "../src/i18n/I18nManager";
import type { StorageAdapter } from "../src/services/StorageService";

class MemoryStorage implements StorageAdapter {
  public readonly values = new Map<string, unknown>();
  public async load<T>(key: string): Promise<T | null> { return (this.values.get(key) as T | undefined) ?? null; }
  public async save<T>(key: string, value: T): Promise<void> { this.values.set(key, value); }
  public async remove(key: string): Promise<void> { this.values.delete(key); }
}
const create = (storage = new MemoryStorage()) => new I18nManager(new LocaleRepository(storage), new TranslationDictionary(), new LocaleFormatter());

describe("escolha de idioma no primeiro uso", () => {
  it("sem idioma salvo o app pergunta; depois da escolha, nunca mais", async () => {
    const storage = new MemoryStorage(), manager = create(storage);
    await manager.initialize("es-AR");
    assert.equal(manager.locale, "es", "o idioma do aparelho vem pré-selecionado");
    assert.equal(await manager.hasStoredLocale(), false);
    await manager.setLocale("en-US");
    assert.equal(await manager.hasStoredLocale(), true);
    const next = create(storage); assert.equal(await next.initialize("pt-BR"), "en-US", "a escolha vale nas próximas aberturas");
  });

  it("um valor salvo inválido conta como não escolhido", async () => {
    const storage = new MemoryStorage(); storage.values.set("locale", "fr-FR");
    assert.equal(await create(storage).hasStoredLocale(), false);
  });

  it("a tela mostra o próprio texto no idioma marcado, sem trocar o app antes de confirmar", async () => {
    const manager = create(); await manager.initialize("pt-BR");
    assert.equal(manager.tIn("en-US", "language.title"), "Choose your language");
    assert.equal(manager.tIn("es", "language.title"), "Elige el idioma");
    assert.equal(manager.tIn("pt-BR", "language.continue"), "Continuar");
    assert.equal(manager.locale, "pt-BR");
  });

  it("cada idioma aparece escrito na própria língua, com Portugal logo após o Brasil", () => {
    assert.deepEqual(create().options().map(option => option.label), ["English (USA)", "Português (Brasil)", "Português (Portugal)", "Español"]);
    assert.deepEqual(create().options().map(option => option.value), ["en-US", "pt-BR", "pt-PT", "es"]);
  });

  it("a ordem da lista não muda o idioma de ninguém: o do aparelho e o já escolhido continuam valendo", async () => {
    assert.equal(await create().initialize("pt-BR"), "pt-BR");
    assert.equal(await create().initialize(["es-MX", "en-US"]), "es");
    assert.equal(await create().initialize("fr-FR"), "en-US", "sem nenhum idioma suportado, sugere inglês");
    const storage = new MemoryStorage(); await create(storage).setLocale("pt-BR");
    assert.equal(await create(storage).initialize("en-US"), "pt-BR");
  });

  it("na inicialização a escolha vem antes da tela de entrar com o Google", () => {
    const app = readFileSync("src/core/App.ts", "utf8");
    const choice = app.indexOf("if (!(await I18nManager.shared.hasStoredLocale())) await this.chooseLanguage(beforeSignIn);");
    const signIn = app.indexOf("const account = FirebaseAccount.required ? await this.signedInAccount(beforeSignIn) : null;");
    assert.ok(choice > 0 && signIn > choice);
    assert.match(readFileSync("src/views/LanguageChoiceView.ts", "utf8"), /try \{ await this\.i18n\.setLocale\(chosen\); \}\n\s+catch \(error\) \{[^\n]*\}\n\s+this\.onChosen\(\);/);
  });
});
