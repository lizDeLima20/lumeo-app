import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { StudioImageImporter, sniffImageType, type ImageCodec } from "../src/studio/media/StudioImageImporter";
import type { StudioImageRepository } from "../src/studio/media/StudioImageStore";
import { formatPageRange, importPages, pageFileKind, PageSourceList, parsePageRange, type PageSource } from "../src/studio/media/StudioPageImporter";
import { drawElement, SceneRenderer } from "../src/studio/visual/SceneRenderer";
import { blankPage, createElement, importedPage, PAGE_BASE, PAGE_HEIGHT, PAGE_WIDTH, pageHeight, readVisualDocument, type BalloonEl, type VisualDocument } from "../src/studio/visual/VisualDocument";
import { VisualEditorModel } from "../src/studio/visual/VisualEditorModel";
import { MemoryComicConversionCache, PreviewReaderHost, previewBook } from "../src/views/studio/StudioComicPreview";

/* Lumeo Web, made equal to the Android app and the Estúdio improved: pages imported from PDF, pictures
 * and CBZ/CBR with their own shape and resolution, the preview in Lumeo's own comic reader, the speech
 * balloon the reader recognizes, Premium in the browser with real status only, and the layout that
 * uses the whole window on the web without touching the Android app. */
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const doc = (): VisualDocument => ({ schema: 2, projectId: "p", width: PAGE_WIDTH, height: PAGE_HEIGHT, revision: 0, cover: blankPage(), pages: [blankPage()] });

describe("Importar páginas: arquivos, lista de páginas e escolha", () => {
  it("reconhece PDF, CBZ, CBR e imagens pelo tipo ou pelo nome; o resto fica de fora", () => {
    assert.equal(pageFileKind({ name: "a.PDF", type: "" }), "pdf");
    assert.equal(pageFileKind({ name: "x", type: "application/pdf" }), "pdf");
    assert.equal(pageFileKind({ name: "hq.cbz", type: "application/zip" }), "cbz");
    assert.equal(pageFileKind({ name: "hq.cbr", type: "" }), "cbr");
    assert.equal(pageFileKind({ name: "p.webp", type: "image/webp" }), "image");
    assert.equal(pageFileKind({ name: "p.JPG", type: "" }), "image");
    assert.equal(pageFileKind({ name: "notas.txt", type: "text/plain" }), null);
    assert.equal(pageFileKind({ name: "anim.gif", type: "image/gif" }), null);
  });

  it("a lista digitada vira páginas (1-3, 5, 8-), sem repetir e dentro do total", () => {
    assert.deepEqual(parsePageRange("1-3, 5", 10), [0, 1, 2, 4]);
    assert.deepEqual(parsePageRange("8-", 10), [7, 8, 9]);
    assert.deepEqual(parsePageRange("-2; 2 3-1", 10), [0, 1, 2]);
    assert.deepEqual(parsePageRange("0, 11, abc", 10), []);
    assert.deepEqual(parsePageRange("", 10), []);
    assert.equal(formatPageRange([0, 1, 2, 4, 7, 8]), "1-3, 5, 8-9");
    assert.equal(formatPageRange([3]), "4");
  });

  it("vários arquivos são uma sequência de páginas, na ordem, e são fechados juntos", async () => {
    const closed: string[] = [];
    const source = (name: string, count: number): PageSource => ({ name, count, preview: async index => new Blob([`${name}:${index}:p`]),
      full: async index => new Blob([`${name}:${index}`]), close: async () => { closed.push(name); } });
    const list = new PageSourceList([source("a.pdf", 2), source("b.cbz", 3)]);
    assert.equal(list.count, 5);
    assert.equal(await (await list.full(0)).text(), "a.pdf:0");
    assert.equal(await (await list.full(2)).text(), "b.cbz:0");
    assert.equal(await (await list.preview(4, 100)).text(), "b.cbz:2:p");
    assert.throws(() => list.locate(5), RangeError);
    await list.close(); assert.deepEqual(closed, ["a.pdf", "b.cbz"]);
  });

  it("as páginas escolhidas entram uma a uma, com a forma de cada uma; uma ilegível não derruba as outras", async () => {
    const sizes = [{ width: 2480, height: 3508 }, { width: 3000, height: 2000 }, { width: 800, height: 800 }];
    const seen: number[] = [], progress: string[] = [], loaded: string[] = [];
    const source = { full: async (index: number) => { seen.push(index); if (index === 1) throw new Error("broken"); return new Blob(["x"]); } };
    const importer = { importPage: async () => { const size = sizes[seen.at(-1)!]!; return { id: `img${seen.at(-1)}`, ...size }; } };
    const result = await importPages(source, [0, 1, 2], importer, { onProgress: value => progress.push(`${value.done}/${value.total}`), onImage: async id => { loaded.push(id); } });
    assert.deepEqual(seen, [0, 1, 2]); assert.deepEqual(result.failed, [1]); assert.deepEqual(progress, ["1/3", "2/3", "3/3"]);
    assert.deepEqual(loaded, ["img0", "img2"]);
    assert.equal(result.pages.length, 2);
    assert.equal(result.pages[0]!.height, Math.round(PAGE_WIDTH * 3508 / 2480), "A4: a proporção da página fica");
    assert.equal(result.pages[1]!.height, 1000, "quadrada");
    const base = result.pages[0]!.elements[0]!;
    assert.equal(base.type, "image"); assert.equal(base.name, PAGE_BASE); assert.equal(base.locked, true);
    assert.deepEqual([base.x, base.y, base.w, base.h], [0, 0, PAGE_WIDTH, result.pages[0]!.height]);
    assert.equal(base.type === "image" && base.fit, "contain", "nunca corta a arte");
  });

  it("cancelar para na hora, sem trazer o resto", async () => {
    const job = new AbortController(); let calls = 0;
    const importer = { importPage: async () => { calls++; job.abort(); return { id: "x", width: 10, height: 10 }; } };
    await assert.rejects(importPages({ full: async () => new Blob(["x"]) }, [0, 1, 2], importer, { signal: job.signal }), { name: "AbortError" });
    assert.equal(calls, 1);
  });
});

describe("Páginas com a própria forma e resolução", () => {
  it("a altura de cada página é guardada só dentro dos limites; fora deles, a página 2:3 do Estúdio", () => {
    assert.equal(pageHeight({}), PAGE_HEIGHT);
    assert.equal(pageHeight({ height: 700 }), 700);
    assert.equal(pageHeight({ height: 100 }), PAGE_HEIGHT);
    assert.equal(pageHeight({ height: Number.NaN }), PAGE_HEIGHT);
    assert.equal(importedPage("a", { width: 100, height: 10_000 }).height, 4000, "tira muito alta: no limite");
    assert.equal(importedPage("a", { width: 10_000, height: 100 }).height, 250, "tira muito larga: no limite");
    const stored = { ...doc(), pages: [{ ...blankPage(), height: 1414 }, { ...blankPage(), height: 99999 }, blankPage()] };
    const back = readVisualDocument(JSON.parse(JSON.stringify(stored)))!;
    assert.deepEqual(back.pages.map(page => page.height), [1414, undefined, undefined]);
  });

  it("importar páginas é um passo só de desfazer, depois da página atual; a página em branco de uma HQ nova dá lugar a elas", () => {
    const model = new VisualEditorModel(doc(), "pages");
    const pages = [importedPage("a", { width: 2, height: 3 }), importedPage("b", { width: 3, height: 2 })];
    model.insertPages(pages);
    assert.equal(model.document.pages.length, 2, "a página vazia foi substituída");
    assert.equal(model.pageIndex, 0);
    model.addPage();
    model.insertPages([importedPage("c", { width: 1, height: 1 })], model.pages.length);
    assert.equal(model.document.pages.length, 4); assert.equal(model.pageIndex, 3);
    model.undo(); assert.equal(model.document.pages.length, 3);
    model.undo(); model.undo(); assert.equal(model.document.pages.length, 1, "de volta à HQ nova");
    const cover = new VisualEditorModel(doc(), "cover"); cover.insertPages(pages); assert.equal(cover.document.pages.length, 1, "a capa não recebe páginas");
  });

  it("um elemento novo vai para o centro da página que está aberta, mesmo numa página de outra forma", () => {
    const model = new VisualEditorModel({ ...doc(), pages: [importedPage("a", { width: 3, height: 2 })] }, "pages");
    const text = model.add("text");
    assert.equal(text.y + text.h / 2, Math.round(pageHeight(model.page) / 2));
  });

  it("a exportação guarda a resolução da página importada (até o limite seguro); a do Estúdio continua 1600 px", () => {
    const own = blankPage(); own.elements.push(createElement("text"));
    assert.equal(SceneRenderer.scaleFor(own, new Map()), SceneRenderer.SCALE);
    const page = importedPage("art", { width: 2480, height: 3508 });
    assert.equal(SceneRenderer.scaleFor(page, new Map([["art", { width: 2480 }]])), 2.48);
    assert.equal(SceneRenderer.scaleFor(page, new Map([["art", { width: 800 }]])), SceneRenderer.SCALE, "arte pequena não fica menor que o normal");
    const tall = importedPage("art", { width: 1000, height: 4000 });
    const scale = SceneRenderer.scaleFor(tall, new Map([["art", { width: 3200 }]]));
    assert.ok(PAGE_WIDTH * scale * 4000 * scale <= SceneRenderer.MAX_PIXELS + 1, "nunca passa do limite de pixels");
  });

  it("o tipo da imagem vem dos primeiros bytes; uma página grande é reduzida a 3200 px, uma normal fica como está", async () => {
    assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
    assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
    assert.equal(sniffImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), "image/webp");
    assert.equal(sniffImageType(new TextEncoder().encode("<svg xmlns=")), null, "SVG (pode ter script) não entra");
    const kept: { type: string; width: number }[] = [];
    const store = { put: async (blob: Blob, width: number) => { kept.push({ type: blob.type, width }); return `id${kept.length}`; } } as unknown as StudioImageRepository;
    const codec = (width: number, height: number): ImageCodec => ({ size: async () => ({ width, height }),
      shrink: async (_blob, max) => { const scale = max / Math.max(width, height); return { blob: new Blob(["s"], { type: "image/jpeg" }), width: Math.round(width * scale), height: Math.round(height * scale) }; } });
    const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])]);
    const big = await new StudioImageImporter(store, codec(6000, 9000)).importPage(png);
    assert.deepEqual([big.width, big.height], [2133, StudioImageImporter.PAGE_MAX_SIDE]);
    const normal = await new StudioImageImporter(store, codec(1600, 2400)).importPage(png);
    assert.deepEqual([normal.width, normal.height], [1600, 2400]);
    assert.equal(kept.at(-1)!.type, "image/png", "o tipo verdadeiro, não o nome");
    await assert.rejects(new StudioImageImporter(store, codec(10, 10)).importPage(new Blob(["<svg/>"])), { code: "UNSUPPORTED_IMAGE" });
  });
});

describe("Prévia no leitor de HQs do Lumeo", () => {
  it("o leitor recebe a HQ da memória: nada na biblioteca, nenhum progresso guardado", async () => {
    const book = previewBook({ bytes: new Uint8Array([37, 80, 68, 70]), title: "A Torre", author: "Ana" }, "studio-preview-1");
    assert.equal(book.fileType, "pdf"); assert.equal(book.contentType, "comic"); assert.equal(book.title, "A Torre");
    const host = new PreviewReaderHost(book, new Blob([new Uint8Array([37, 80, 68, 70])]), {} as never);
    const source = await host.source();
    assert.equal(source.book, book); assert.equal(source.progress, null); assert.equal(source.lima, null);
    assert.equal(await host.saveReflow(book), book, "o progresso não vai a lugar nenhum");
  });

  it("os balões achados pelo leitor ficam só na memória da prévia e somem ao fechar", async () => {
    const cache = new MemoryComicConversionCache();
    const page = { page: { index: 2 }, asset: {} } as never;
    await cache.savePage("k", page); await cache.complete("k", { document: {} } as never);
    assert.equal(await cache.page("k", 2), page); assert.ok(await cache.completed("k"));
    cache.clear(); assert.equal(await cache.page("k", 2), undefined); assert.equal(await cache.completed("k"), undefined);
  });

  it("é o mesmo leitor da biblioteca, com o mesmo motor de balões; a prévia não guarda progresso nem anuncia fim de leitura", () => {
    const view = read("src/views/ComicReaderView.ts"), preview = read("src/views/studio/StudioComicPreview.ts");
    assert.match(preview, /await import\("\.\.\/ComicReaderView"\)/);
    assert.match(preview, /new ComicReaderView\(id, host, this\.context\.theme\(\), \(\) => dialog\.close\(\), \(\) => undefined, \[\], \{ preview: true, conversionCache: this\.cache \}\)/);
    assert.match(view, /if \(!this\.options\.preview && !this\.completedAnnounced/);
    assert.match(preview, /requestFullscreen/); assert.match(preview, /if \(!event\.ctrlKey && !event\.metaKey\) return;/);
    // Back to the editor: the dialog closes over it, the editor itself never left the screen.
    const editor = read("src/views/studio/StudioEditor.ts");
    assert.match(editor, /await this\.flush\(\);\s*const file = await this\.studio\.exporter\(\)\.export\(this\.project, "pdf"/);
  });

  it("o balão de fala é a elipse clássica (o que o leitor reconhece), com o texto dentro dela", () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_t, name) => (name === "measureText" ? () => ({ width: 10 }) : typeof name === "string" ? (..._args: unknown[]) => { calls.push(name); } : undefined), set: () => true }) as unknown as CanvasRenderingContext2D;
    const balloon = { ...createElement("balloon"), text: "OLÁ" } as BalloonEl;
    drawElement(ctx, balloon, () => null);
    assert.ok(calls.includes("ellipse"), "fala = elipse");
    assert.ok(!calls.includes("arcTo"), "sem o retângulo arredondado antigo");
    assert.ok(calls.includes("fillText"));
  });
});

describe("Lumeo Web: igual ao Android, a janela inteira, nenhum botão morto", () => {
  it("o layout largo vale só no navegador; o Android (tablets também) fica como está", () => {
    const main = read("src/main.ts"), css = read("src/styles/web-desktop.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.match(main, /document\.documentElement\.dataset\.platform = Capacitor\.isNativePlatform\(\) \? Capacitor\.getPlatform\(\) : "web";/);
    assert.ok(main.indexOf('import "./styles/web-desktop.css"') > main.indexOf('import "./styles/community.css"'), "carregado por último");
    const inMedia = [...css.matchAll(/@media[^{]+\{([\s\S]*?)\n\}/g)].map(match => match[1]!).join("\n");
    const selectors = [...inMedia.matchAll(/^\s*([^@{}\n][^{]*)\{/gm)].flatMap(match => match[1]!.split(",").map(part => part.trim())).filter(Boolean);
    assert.ok(selectors.length > 20);
    for (const selector of selectors) assert.match(selector, /^:root\[data-platform="web"\]/, selector);
  });

  it("a barra do site mostra os lugares e \"Adicionar link\" à vista; o resto vai para \"Mais\"", () => {
    const header = read("src/views/HeaderView.ts");
    assert.match(header, /new Set\(\[\s*"drawer\.premium",\s*"drawer\.share",\s*"ui\.settings\.title",\s*"ui\.navigation\.logout",\s*\]\)/);
    assert.match(header, /const web = !Capacitor\.isNativePlatform\(\);\s*const onBar = web \?/);
    assert.match(header, /this\.personalAndroid \|\| !Capacitor\.isNativePlatform\(\) \? this\.onAddDriveLink : undefined/);
    assert.match(header, /if \(web && item\.route === "import" && this\.onAddDriveLink\) desktopNav\.append\(this\.addLinkButton\(\)\);/);
    assert.doesNotMatch(header, /header-more__item--drive/, "não fica escondido no menu Mais");
  });

  it("Explorar no site é a biblioteca pessoal do Google Drive, a mesma tela do Android, com \"Adicionar link\" à vista", () => {
    const app = read("src/core/App.ts"), drive = read("src/views/PersonalDriveLibraryView.ts");
    assert.match(drive, /const web = !Capacitor\.isNativePlatform\(\);\s*if \(web\) \{\s*const addLink = this\.createElement\("button", "button button--primary personal-drive-library__add-link"/);
    assert.match(drive, /addLink\.addEventListener\("click", \(\) => \{ if \(!document\.querySelector\("dialog\[open\] \.personal-drive-library__manager"\)\) openManager\(\); \}\);/);
    assert.match(drive, /tr\(web \? "drive\.addWithButton" : "drive\.addFromMenu"\)/, "o Android continua com a mensagem de sempre");
    assert.match(drive, /Capacitor\.isNativePlatform\(\) \? "drive\.error\.keyRejected" : "drive\.error\.webKeyRejected"/);
    assert.match(app, /if \(this\.personal \|\| !Capacitor\.isNativePlatform\(\)\) \{\s*const drive = new GoogleDriveLibraryService\(\);\s*return new PersonalDriveLibraryView/);
    assert.match(app, /if \(\(this\.personal \|\| !Capacitor\.isNativePlatform\(\)\) && remoteOnly\.includes\(route\)\) return "library";/);
  });

  it("Premium no navegador: status real do servidor, assinatura no app Android, nenhuma compra simulada", () => {
    const view = read("src/views/PremiumView.ts"), app = read("src/core/App.ts"), billing = read("src/monetization/WebPremiumBilling.ts");
    const web = view.slice(view.indexOf("private renderWeb("), view.indexOf("private freeCard("));
    assert.doesNotMatch(web, /purchase\(|annualOffer|products\(/, "o site não compra nem lista produtos");
    assert.match(web, /this\.premium\.restore\(\)/); assert.match(web, /web\.appUrl/); assert.match(web, /rel = "noopener noreferrer"/);
    assert.match(billing, /"\/premium\/entitlement"/);
    assert.match(billing, /purchase\(\): Promise<ServerEntitlement> \{ throw new Error\("PURCHASE_NOT_ON_WEB"\); \}/);
    assert.match(app, /Capacitor\.isNativePlatform\(\) \? null : \{\s*appUrl: LUMEO_PLAY_URL,/);
  });

  it("OneDrive só aparece onde está configurado (sem botões que não fazem nada)", () => {
    assert.match(read("src/views/SettingsView.ts"), /if \(this\.oneDrive && this\.oneDrive\.connections\.config\.enabled\)/);
  });

  it("todos os textos novos existem nos 4 idiomas, traduzidos", () => {
    const keys = Object.keys(PT_BR).filter(key => /^(studio\.(import|preview|editor)\.|premium\.web\.|ui\.navigation\.more|drive\.(addLinkButton|addWithButton|error\.webKeyRejected))/.test(key));
    assert.ok(keys.length >= 45, `${keys.length} chaves`);
    for (const key of keys) for (const [name, catalog] of [["pt-PT", PT_PT], ["en-US", EN_US], ["es", ES]] as const) {
      const value = (catalog as Record<string, string>)[key];
      assert.ok(value && value.trim(), `${name} ${key}`);
      const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort().join(",");
      assert.equal(params(value!), params((PT_BR as Record<string, string>)[key]!), `${name} ${key}: mesmos parâmetros`);
    }
    for (const key of ["studio.import.open", "studio.preview.open", "premium.web.subscribe", "ui.navigation.more"]) {
      assert.notEqual((EN_US as Record<string, string>)[key], (PT_BR as Record<string, string>)[key], `${key} em inglês`);
    }
  });
});
