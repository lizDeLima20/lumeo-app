import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(path, "utf8");
const java = (name: string) => read(`android/app/src/main/java/com/lumeo/reader/${name}.java`);
const method = (source: string, start: string, end: string) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

/** 2026-11-21: "Sair da conta" kept the reader signed in; shelves' highlight label; library search; banner test APK. */
describe("Sair da conta encerra a sessão de verdade e fecha o app", () => {
  it("o player de audiolivro é solto antes de parar: serviço ligado não termina com stopService", () => {
    const plugin = java("FirebaseAccountPlugin");
    const signOut = method(plugin, "public void signOut(PluginCall call)", "private void releaseAudiobookSession");
    assert.ok(signOut.indexOf("releaseAudiobookSession();") < signOut.indexOf("AudiobookPlaybackService.stopForPrivacy"), "solta o MediaController antes de parar o serviço");
    assert.match(plugin, /getBridge\(\)\.getPlugin\("NativeAudiobook"\)[\s\S]*releaseForSignOut\(\)/);
    const audio = java("NativeAudiobookPlugin");
    assert.match(method(audio, "void releaseForSignOut()", "protected void handleOnDestroy"), /controller\.release\(\); controller = null;[\s\S]*MediaController\.releaseFuture\(connecting\);[\s\S]*connecting = null;/);
  });

  it("sair nunca depende do player: falha ou demora ainda encerram o Firebase e o seletor do Google", () => {
    const plugin = java("FirebaseAccountPlugin");
    const signOut = method(plugin, "public void signOut(PluginCall call)", "private void releaseAudiobookSession");
    assert.doesNotMatch(signOut, /call\.reject/);
    assert.equal(signOut.match(/finishSignOut\(call\)/g)?.length, 3, "sem conta, depois do player e no tempo-limite");
    assert.match(signOut, /PLAYER_STOP_TIMEOUT_MS/);
    assert.match(plugin, /private static final long PLAYER_STOP_TIMEOUT_MS = 8_000;/);
    const finish = method(plugin, "private void finishSignOut", "private void signInToFirebase");
    assert.match(finish, /FirebaseAuth\.getInstance\(\)\.signOut\(\);[\s\S]*clearCredentialStateAsync\(new ClearCredentialStateRequest\(\)/);
  });

  it("depois de sair o app fecha e a próxima abertura pede login, sem apagar arquivos", () => {
    const plugin = java("FirebaseAccountPlugin");
    assert.match(method(plugin, "public void closeApp(PluginCall call)", "/** Main thread"), /call\.resolve\(\);[\s\S]*finishAndRemoveTask/);
    assert.match(read("src/services/FirebaseAccount.ts"), /closeApp\(\): Promise<void>;[\s\S]*public static async closeApp\(\): Promise<void> \{\s*await NativeFirebaseAccount\.closeApp\(\);/);
    // Boot asks Firebase for the user: none means the sign-in screen, never an automatic sign-in.
    const app = read("src/core/App.ts");
    assert.match(app, /if \(state\.user\) return state\.user;\n\s+await beforeSignIn\(\);/);
    assert.doesNotMatch(read("src/views/AccountGateView.ts"), /constructor[\s\S]*signInWithGoogle\(\)[\s\S]*render\(\)/, "a tela de entrada só chama o Google ao toque");
    assert.doesNotMatch(read("android/app/src/main/java/com/lumeo/reader/FirebaseAccountPlugin.java"), /setAutoSelectEnabled\(true\)/);
  });
});

describe("prateleiras: o título e o progresso do livro destacado ficam sem fundo nem borda", () => {
  const css = read("src/styles/library.css");
  const rules = [...css.matchAll(/(?:^|})([^{}]*\.book-focus-label[^{}]*)\{([^}]*)\}/g)].map(match => ({ selector: match[1], body: match[2] }));

  it("o rótulo não tem fundo, borda, sombra nem desfoque", () => {
    const base = rules.find(rule => rule.selector.trim() === ".book-focus-label" && rule.body.includes("position:absolute"));
    assert.ok(base);
    assert.match(base.body, /border:0/);
    assert.match(base.body, /background:none/);
    assert.match(base.body, /box-shadow:none/);
    for (const rule of rules) assert.doesNotMatch(rule.body, /background(?!:none)|backdrop-filter|box-shadow(?!:none)|border:(?!0)/, rule.selector);
  });

  it("texto, progresso e animação continuam", () => {
    assert.match(css, /animation:book-label-in 420ms 180ms/);
    assert.match(css, /\.book-focus-label__progress\{color:var\(--color-primary\)/);
    assert.match(read("src/components/BookFocusLabel.ts"), /ui\.book\.readingProgress/);
  });
});

describe("Minha Biblioteca sem o campo Buscar livros", () => {
  it("a tela de prateleiras não tem busca, nem estilo sobrando", () => {
    const view = read("src/views/LibraryView.ts");
    assert.doesNotMatch(view, /library-search|type="search"|ui\.library\.search/);
    assert.doesNotMatch(read("src/styles/library.css"), /library-search/);
    assert.match(view, /section\.append\(heading\);/);
  });

  it("Explorar Livros e Explorar HQs mantêm suas buscas", () => {
    const explore = read("src/views/PersonalDriveLibraryView.ts");
    assert.match(explore, /search\.type = "search"; search\.placeholder = tr\("drive\.searchBooks"\)/);
    assert.match(explore, /mode === "comic" \? tr\("drive\.searchComics"\) : tr\("drive\.searchBooks"\)/);
  });
});

describe("APK de teste com banners: aparelhos de teste do AdMob", () => {
  it("testDeviceIds opcional, validado, vira recurso e é aplicado antes de iniciar o SDK", () => {
    const gradle = read("android/app/build.gradle");
    assert.match(gradle, /admob\.getProperty\('testDeviceIds'\)/);
    assert.match(gradle, /\[0-9A-Fa-f\]\{32\}/);
    assert.match(gradle, /defaultConfig\.resValue 'string', 'lumeo_admob_test_devices'/);
    const ads = java("LumeoAdsPlugin");
    const start = method(ads, "private void startSdk", "public void showBanner");
    assert.ok(start.indexOf("applyTestDevices();") < start.indexOf("MobileAds.initialize"));
    assert.match(ads, /setTestDeviceIds\(Arrays\.asList\(ids\.split\(","\)\)\)/);
  });

  it("vídeos premiados continuam desligados sem rewards=true", () => {
    const gradle = read("android/app/build.gradle");
    assert.match(gradle, /def admobRewardsReady = admobRealReady && admobRewardedId && admob\.getProperty\('rewards'\)\?\.trim\(\) == 'true'/);
    // Only rewards=true turns them on in a store build; the one exception is a test APK built with
    // -PlumeoRewardDiagnostic=true (Google's test video, refused for a bundle).
    assert.match(gradle, /resValue 'bool', 'lumeo_rewards_required', admobRewardsReady \|\| \(rewardPreview && admobRealReady\) \? 'true' : 'false'/);
    // A bundle never carries it: refused with the other test-only items before anything is built.
    assert.match(gradle, /def bundling = gradle\.startParameter\.taskNames\.any \{ it\.toLowerCase\(\)\.contains\('bundle'\) \}/);
    assert.match(gradle, /if \(rewardPreview\) refused << 'lumeoRewardDiagnostic \(rewarded preview and diagnostic screen\)'/);
    assert.match(gradle, /if \(bundling\) throw new GradleException\('lumeoRewardDiagnostic is for test APKs only, never a bundle'\)/);
  });
});
