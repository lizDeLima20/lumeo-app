import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { I18nManager, LocaleFormatter, LocaleRepository, SUPPORTED_LOCALES, TranslationDictionary, type SupportedLocale } from "../src/i18n/I18nManager";
import { PRIVACY_POLICY } from "../src/i18n/PrivacyPolicyContent";
import { RESIDUAL_ROWS, RESIDUAL_SOURCES, residualCopy } from "../src/i18n/ResidualCopy";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { MONETIZATION } from "../src/monetization/MonetizationConfig";

class Memory { public values = new Map<string, unknown>(); public async load<T>(key: string) { return (this.values.get(key) ?? null) as T | null; } public async save<T>(key: string, value: T) { this.values.set(key, value); } public async remove(key: string) { this.values.delete(key); } }
const create = (storage = new Memory()) => new I18nManager(new LocaleRepository(storage as never), new TranslationDictionary(), new LocaleFormatter());
const parameters = (text: string) => [...new Set(text.match(/\{[\w.-]+\}/g) ?? [])].sort();
const catalogs = { "pt-BR": PT_BR, "pt-PT": PT_PT, "en-US": EN_US, es: ES } as Readonly<Record<SupportedLocale, Readonly<Record<string, string>>>>;
const BRAZILIAN = /\b(telas?|celular|configurações|assinatura anual|assinar|baixar|baixando|baixad[oa]s?|salvar|salvando|você|usuários?|aplicativo|gêneros?|compartilh\w+|conexão|acessar|cadastr\w+|digite|confira|HQs?|quadrinhos|gibi|mangá|fichário|grif\w+|trecho|sumário|marrom|player|gerenciar|senhas?|downloads?|pular|login|requisição|buscar)\b/i;

describe("catálogo pt-PT", () => {
  it("todos os idiomas têm as mesmas chaves, parâmetros e formas de plural", () => {
    const base = Object.keys(PT_BR).sort();
    for (const locale of SUPPORTED_LOCALES) {
      assert.deepEqual(Object.keys(catalogs[locale]).sort(), base, locale);
      for (const key of base) {
        assert.deepEqual(parameters(catalogs[locale][key]!), parameters(PT_BR[key as keyof typeof PT_BR]), `${locale} ${key}`);
        if (locale === "pt-PT") assert.equal(PT_PT[key as keyof typeof PT_PT].split("|").length, PT_BR[key as keyof typeof PT_BR].split("|").length, key);
      }
    }
  });

  it("nenhuma mensagem usa vocabulário brasileiro", () => {
    for (const [key, value] of Object.entries(PT_PT)) assert.doesNotMatch(value, BRAZILIAN, key);
    for (const [ptPt] of RESIDUAL_ROWS) { assert.doesNotMatch(ptPt, BRAZILIAN, ptPt); assert.doesNotMatch(ptPt, /arquivo/i, ptPt); }
  });

  it("\"Arquivo\" só nomeia o Fichário de estudo; um ficheiro é sempre \"ficheiro\"", () => {
    const sheet = ["selection.addToSheet", "study.chapter.close", "study.chapter.open", "study.chapter.searchPlaceholder", "study.chapter.title", "ui.chapter.closeSheet", "ui.chapter.search", "ui.chapter.sheet", "ui.reader.openSheet"];
    assert.deepEqual(Object.entries(PT_PT).filter(([, value]) => /arquivo/i.test(value)).map(([key]) => key).sort(), sheet);
    assert.doesNotMatch(Object.values(PT_PT).join(" "), /dossiê/i);
  });

  it("usa o vocabulário combinado", () => {
    assert.equal(PT_PT["onedrive.file"], "Ficheiro");
    assert.equal(PT_PT["ui.settings.title"], "Definições");
    assert.match(PT_PT["reader.screenBrightness.system"], /telemóvel/);
    assert.match(PT_PT["reader.brightness"], /ecrã/);
    assert.match(PT_PT["premium.manage"], /subscrição/);
    assert.equal(PT_PT["premium.subscribe"], "Subscrever");
  });

  it("uma chave ausente continua caindo no catálogo-base brasileiro", () => {
    const dictionary = new TranslationDictionary({ ...catalogs, "pt-PT": {} } as never);
    assert.equal(dictionary.translate("pt-PT", "ui.common.back"), PT_BR["ui.common.back"]);
  });
});

describe("detecção de idioma", () => {
  const cases: Array<[string, string | readonly string[], SupportedLocale]> = [
    ["Brasil", "pt-BR", "pt-BR"], ["Estados Unidos", "en-US", "en-US"], ["Canadá (inglês)", "en-CA", "en-US"], ["Reino Unido", "en-GB", "en-US"],
    ["Portugal", "pt-PT", "pt-PT"], ["Espanha", "es-ES", "es"], ["México", "es-MX", "es"], ["Colômbia", "es-CO", "es"], ["Chile", "es-CL", "es"],
    ["Canadá (francês, com inglês na lista)", ["fr-CA", "en-CA"], "en-US"], ["Canadá só em francês", "fr-CA", "en-US"], ["França", "fr-FR", "en-US"],
    ["Japão", ["ja-JP"], "en-US"], ["lista vazia", [], "en-US"], ["primeiro suportado da lista", ["de-DE", "pt-PT", "en-US"], "pt-PT"], ["ordem da lista", ["en-GB", "pt-PT"], "en-US"],
    ["português sem região", "pt", "pt-BR"], ["Angola", "pt-AO", "pt-BR"], ["Moçambique", "pt-MZ", "pt-BR"], ["minúsculas", "pt-pt", "pt-PT"], ["sublinhado", "pt_PT", "pt-PT"], ["com escrita", "pt-Latn-PT", "pt-PT"],
  ];
  for (const [name, languages, expected] of cases) it(`${name} → ${expected}`, () => assert.equal(create().detect(languages), expected));

  it("a preferência salva prevalece sobre o idioma do aparelho e sobrevive a reinícios", async () => {
    const storage = new Memory();
    await create(storage).setLocale("pt-PT");
    const again = create(storage);
    assert.equal(await again.initialize("en-US"), "pt-PT");
    assert.equal(await again.hasStoredLocale(), true);
    await again.setLocale("pt-BR");
    assert.equal(await create(storage).initialize("pt-PT"), "pt-BR");
  });
});

describe("formatação em pt-PT", () => {
  it("plural: em Portugal zero é plural; no Brasil continua singular", async () => {
    const portugal = create(); await portugal.initialize("pt-PT");
    assert.equal(portugal.plural("format.books", 0), "0 livros");
    assert.equal(portugal.plural("format.books", 1), "1 livro");
    assert.equal(portugal.plural("format.books", 2), "2 livros");
    const brazil = create(); await brazil.initialize("pt-BR");
    assert.equal(brazil.plural("format.books", 0), "0 livro");
  });

  it("datas e números seguem o idioma escolhido", () => {
    const format = new LocaleFormatter(), date = "2027-03-05T12:00:00Z";
    assert.equal(format.date(date, "pt-PT", { dateStyle: "short", timeZone: "UTC" }), "05/03/27");
    assert.equal(format.date(date, "en-US", { dateStyle: "short", timeZone: "UTC" }), "3/5/27");
    assert.equal(format.number(1.5, "pt-PT"), "1,5");
    assert.equal(format.number(1.5, "en-US"), "1.5");
    assert.equal(format.duration(120, "pt-PT"), "2 horas");
    assert.equal(format.fileSize(1536, "pt-PT"), "1,5 KB");
    assert.equal(format.name("pt-PT"), "Português (Portugal)");
  });
});

describe("mensagens fixas no código", () => {
  const sources = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src", "android/app/src/main/java"], { encoding: "utf8" }).split("\n")
    .filter(path => /\.(ts|java)$/.test(path) && !path.includes("PortugalResidualCopy")).map(path => readFileSync(path, "utf8")).join("\n");

  it("cada mensagem revista ainda existe no código", () => {
    for (const message of RESIDUAL_SOURCES) assert.ok(sources.includes(message), message);
  });

  it("cada idioma tem a sua tradução, e o português do Brasil não muda", () => {
    assert.equal(residualCopy("O arquivo selecionado está vazio.", "pt-PT"), "O ficheiro selecionado está vazio.");
    assert.equal(residualCopy("O arquivo selecionado está vazio.", "en-US"), "The selected file is empty.");
    assert.equal(residualCopy("O arquivo selecionado está vazio.", "es"), "El archivo seleccionado está vacío.");
    assert.equal(residualCopy("O arquivo selecionado está vazio.", "pt-BR"), "O arquivo selecionado está vazio.");
    assert.equal(residualCopy("O conteúdo do arquivo não corresponde ao formato PDF.", "en-US"), "The file's content does not match the PDF format.");
    assert.equal(residualCopy("Escolha uma página entre 1 e 12.", "es"), "Elige una página entre 1 y 12.");
    for (const [ptPt, en, es] of RESIDUAL_ROWS) { assert.ok(ptPt.trim() && en.trim() && es.trim()); assert.doesNotMatch(en, /[ãõ]|\b(não|arquivo|livro)\b/i, en); assert.doesNotMatch(es, /[ãõ]|\b(não|livro|arquivo)\b/i, es); }
  });

  it("só a mensagem inteira é trocada; o resto, como um título de livro, fica igual", () => {
    assert.equal(residualCopy("O arquivo selecionado está vazio. E depois", "en-US"), "O arquivo selecionado está vazio. E depois");
    assert.equal(residualCopy("constructor", "pt-PT"), "constructor");
    assert.equal(residualCopy("A Tela Preta", "es"), "A Tela Preta");
  });

  it("os leitores traduzem os próprios erros sem passar pelo conteúdo do livro", () => {
    const comic = readFileSync("src/views/ComicReaderView.ts", "utf8"), reader = readFileSync("src/views/ReaderView.ts", "utf8");
    assert.match(comic, /this\.i18n\.message\(error\.message\)/); assert.match(comic, /status\.textContent = this\.i18n\.message\(message\)/);
    assert.match(reader, /this\.i18n\.message\(error\.message\)/); assert.match(reader, /this\.i18n\.message\(caught\.message\)/); assert.match(reader, /this\.i18n\.message\(message\)/);
    assert.match(readFileSync("src/i18n/ResidualCopy.ts", "utf8"), /closest\("\[data-reader-theme\]"\)/);
  });
});

describe("Política de Privacidade", () => {
  const policies = SUPPORTED_LOCALES.map(locale => [locale, PRIVACY_POLICY[locale]] as const);

  it("os quatro idiomas têm as mesmas seções e parágrafos", () => {
    const shape = PRIVACY_POLICY["pt-BR"].sections.map(section => section.paragraphs.length);
    for (const [locale, policy] of policies) assert.deepEqual(policy.sections.map(section => section.paragraphs.length), shape, locale);
  });

  it("nomeia o que o código usa, em todos os idiomas", () => {
    // Sign-in is Firebase Authentication; Lumeo's server (purchases, rewarded videos) is Supabase.
    const named = ["Firebase Authentication", "Supabase", "Google Play", "AdMob", "MyMemory", "dictionaryapi.dev", "drive.readonly", "Limited Use"];
    for (const [locale, policy] of policies) {
      const text = JSON.stringify(policy);
      for (const name of named) assert.ok(text.includes(name), `${locale}: ${name}`);
    }
  });

  it("confirma no código o que afirma", () => {
    const read = (path: string) => readFileSync(path, "utf8");
    assert.match(read("src/services/GoogleDriveAuthorizationProvider.ts"), /auth\/drive\.readonly/);
    assert.match(read("src/services/study/TranslationService.ts"), /api\.mymemory\.translated\.net/);
    assert.match(read("src/services/study/DictionaryService.ts"), /api\.dictionaryapi\.dev/);
    assert.match(read("android/app/src/main/java/com/lumeo/reader/FirebaseAccountPlugin.java"), /getPhotoUrl/);
    assert.match(read("firestore.rules"), /allow write: if false/);
    assert.doesNotMatch(read("android/app/build.gradle"), /firebase-analytics|firebase-crashlytics/);
    assert.deepEqual([...MONETIZATION.adRoutes], ["library", "genre", "explore", "book", "audiobooks"]);
  });

  it("a versão de Portugal não usa vocabulário brasileiro", () => assert.doesNotMatch(JSON.stringify(PRIVACY_POLICY["pt-PT"]), BRAZILIAN));
});

describe("recursos nativos", () => {
  const names = (path: string) => [...readFileSync(path, "utf8").matchAll(/<string name="([\w]+)">([^<]*)</g)].map(match => [match[1]!, match[2]!] as const);
  const base = "android/app/src/main/res/values", translatable = names(`${base}/strings.xml`).filter(([name]) => /^(audiobook|reminder)_/.test(name));

  for (const folder of ["-pt-rPT", "-en", "-es"]) it(`values${folder} tem os textos de audiolivros e de lembrete, com os mesmos marcadores`, () => {
    const found = new Map(names(`${base}${folder}/strings.xml`));
    for (const [name, value] of translatable) {
      assert.ok(found.has(name), name);
      assert.deepEqual(found.get(name)!.match(/%\d\$s/g) ?? [], value.match(/%\d\$s/g) ?? [], name);
    }
  });

  it("os textos de Portugal não usam vocabulário brasileiro", () => {
    for (const [name, value] of names(`${base}-pt-rPT/strings.xml`)) assert.doesNotMatch(value, BRAZILIAN, name);
  });

  it("as notificações de lembrete vêm dos recursos, não de texto fixo", () => {
    const receiver = readFileSync("android/app/src/main/java/com/lumeo/reader/ReadingReminderReceiver.java", "utf8");
    assert.doesNotMatch(receiver, /Hora da sua|Que tal/);
  });
});
