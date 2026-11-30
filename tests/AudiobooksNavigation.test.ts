import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const source = (path: string) => readFileSync(path, "utf8");

const screensCopy = readFileSync("src/i18n/locales/screens.ts", "utf8");
it("usa uma única rota de audiobooks no menu e no rodapé, mantendo Ajustes no menu", () => {
  const bottom = source("src/views/MobileBottomNavigation.ts");
  const drawerItems = source("src/navigation/NavigationItem.ts");
  assert.match(bottom, /ui\.navigation\.library[\s\S]*ui\.home\.audiobooks[\s\S]*route: "audiobooks"/);
  assert.match(bottom, /icon: "🎧"/);
  assert.doesNotMatch(bottom, /route: "settings"/);
  assert.match(drawerItems, /ui\.home\.audiobooks", route: "audiobooks"/);
  assert.match(drawerItems, /ui\.settings\.title", route: "settings"/);
});

it("a tela de audiobooks usa o player local e mantém o estado vazio honesto", () => {
  const view = source("src/views/AudiobooksView.ts");
  // Copy lives in the translation catalogue; the view uses its keys.
  assert.match(view, /tr\("audio\.emptyTitle"\)/); assert.match(screensCopy, /"audio\.emptyTitle": "Sua biblioteca de audiolivros está vazia"/);
  assert.match(view, /AudiobookPlayer/);
  assert.match(screensCopy, /Só os capítulos que você reproduzir serão baixados/);
  assert.match(view, /tr\("audio\.addFolder"\)/); assert.match(screensCopy, /"audio\.addFolder": "Adicionar pasta de audiolivros"/);
});

it("o player fechado respeita hidden e não deixa backdrop interceptar a biblioteca", () => {
  const styles = source("src/styles/home.css");
  assert.match(styles, /\.audiobook-miniplayer\[hidden\], \.audiobook-full-player\[hidden\] \{ display: none !important; \}/);
  assert.match(styles, /\.audiobook-full-player \{[^}]*pointer-events: none;/);
  assert.match(styles, /\.audiobook-full-player\.is-open \{ pointer-events: auto; \}/);
});

it("mantém player dentro da viewport e usa uma entrada de histórico para Voltar", () => {
  const view = source("src/views/AudiobooksView.ts");
  const styles = source("src/styles/home.css");
  assert.match(view, /window\.history\.pushState/);
  assert.match(view, /window\.history\.back\(\)/);
  assert.match(view, /tr\("audio\.waitDownload"/); assert.match(screensCopy, /"audio\.waitDownload": "Aguarde o download/);
  assert.match(styles, /\.audiobook-full-player \{ position: fixed; inset: 0; width: 100dvw;/);
  assert.match(styles, /\.audiobook-full-player__panel \{ width: min\(100dvw, 36rem\)/);
  assert.match(styles, /\.audiobook-miniplayer \{ position: fixed;/);
});

it("mantém o disco contínuo no DOM e coordena capa, agulha e reprodução", () => {
  const view = source("src/views/AudiobooksView.ts");
  const styles = source("src/styles/home.css");
  assert.match(view, /audiobook-turntable__brand", "LUMEO"/);
  assert.match(view, /audiobook-turntable__note", "♫"/);
  assert.match(view, /audiobook-turntable__hole/);
  assert.match(view, /audiobook-turntable__arm/);
  // The record is rebuilt only for a new chapter, or once when that chapter's cover becomes
  // known (the cover inside the audio arrives after playback starts).
  assert.match(view, /const visualKey = `\$\{active\.id\}\|\$\{art\.length\}:\$\{art\.slice\(-48\)\}`;/);
  assert.match(view, /visualChapterId !== visualKey/);
  assert.match(view, /audiobook-turntable__cover/);
  assert.match(styles, /\.audiobook-main-player__visual \.audiobook-turntable__record \{ animation:audiobook-disc-spin[^}]*animation-play-state:paused/);
  assert.match(styles, /\.audiobook-main-player__visual\.is-playing \.audiobook-turntable__record \{ animation-play-state:running/);
  assert.match(styles, /\.audiobook-main-player__visual\.is-cueing \.audiobook-turntable__arm/);
  assert.match(styles, /\.audiobook-turntable__arm \{[^}]*transition:transform/);
});

it("exibe o player principal e as coleções em carrossel horizontal", () => {
  const view = source("src/views/AudiobooksView.ts");
  const styles = source("src/styles/home.css");
  assert.match(view, /createMainPlayer/);
  assert.match(view, /audiobook-collections-carousel/);
  assert.match(styles, /\.audiobook-collections-carousel \{[^}]*overflow-x:auto/);
  assert.match(styles, /\.audiobook-main-player \{[^}]*justify-items:center/);
  assert.match(view, /collectionArt\(collection\)/);
  // A touch opens the LP; touching the open one again goes up a level (a source closes). The card
  // is kept between touches (it is not rebuilt), so the toggle compares with the folder open now.
  assert.match(view, /closing = selectedCollectionId === current\.id;\s*selectedCollectionId = closing \? current\.parentId \?\? "" : current\.id;/);
  // 46% of the disc's width puts its centre on the sleeve's edge: half of it outside (was 48%).
  assert.match(styles, /\.audiobook-collection-card\.is-expanded \.audiobook-lp__disc \{ transform:translateX\(46%\)/);
});

it("remove o cabeçalho duplicado e mantém os controles completos abaixo do disco", () => {
  const view = source("src/views/AudiobooksView.ts");
  assert.doesNotMatch(view, /const badge =/);
  assert.doesNotMatch(view, /section\.append\(back, badge/);
  assert.match(view, /audiobook-main-player__timeline/);
  // The secondary row became part of a single row, as in the player design: 15 · ⏮ · ▶ · ⏭ · 15,
  // with the speed between the elapsed and total times.
  assert.match(view, /controls\.append\(rewind, previous, toggle, next, forward\)/);
  assert.match(view, /times\.append\(elapsed, speed, total\)/);
  assert.match(view, /tr\("audio\.rewind"\)/); assert.match(screensCopy, /"audio\.rewind": "Retroceder 15 segundos"/);
  assert.match(view, /tr\("audio\.forward"\)/); assert.match(screensCopy, /"audio\.forward": "Avançar 15 segundos"/);
});

it("aguarda a agulha antes de iniciar o áudio e para durante download", () => {
  const player = source("src/audiobooks/AudiobookPlayer.ts");
  assert.match(player, /cueing: boolean/);
  assert.match(player, /setTimeout\(resolve, 560\)/);
  assert.match(player, /update\(\{ downloading: true, cueing: false/);
  assert.match(player, /await this\.cueAndPlay\(chapter\.id\)/);
});

it("faixa anterior navega diretamente pela fila e próxima respeita os limites", async () => {
  const { queuedNext, queuedPrevious } = await import("../src/audiobooks/AudiobookPlayer.ts");
  const queue = [{ id: "one" }, { id: "two" }, { id: "three" }] as never[];
  assert.equal(queuedPrevious(queue, "two")?.id, "one");
  assert.equal(queuedPrevious(queue, "one"), undefined);
  assert.equal(queuedNext(queue, "two")?.id, "three");
  assert.equal(queuedNext(queue, "three"), undefined);
  assert.doesNotMatch(source("src/audiobooks/AudiobookPlayer.ts"), /currentTime > 3/);
});

it("inicia os seletores de velocidade em 1x e evita promoção permanente de GPU", () => {
  const view = source("src/views/AudiobooksView.ts");
  const styles = source("src/styles/home.css");
  assert.equal((view.match(/speed\.value = "1"/g) ?? []).length, 2);
  assert.doesNotMatch(styles, /audiobook-turntable__record[^}]*will-change/);
  assert.match(styles, /\.audiobook-main-player__visual \{[^}]*width:min\(56vw,13\.25rem\)/);
});
