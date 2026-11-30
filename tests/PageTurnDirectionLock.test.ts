import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { PageTurnEngine, type TurnDirection } from "../src/reader/page-turn/PageTurnEngine";

/* The 3D leaf is mounted for one direction: going back, its textures are the previous page's.
 * Every frame must be drawn for that same direction. When a frame was drawn for the other one,
 * the leaf showed its text mirrored for that frame - what the reader saw on the Phoenix, most
 * often going back, and on fast turns. */
const frames: TurnDirection[] = [], commits: TurnDirection[] = [], mounts: TurnDirection[] = [];
/** Frames drawn for a direction other than the one the leaf was mounted (its textures captured) for. */
let mismatched = 0, mountedFor: TurnDirection | null = null;
const flexible = {
  mounted: true, ready: true, prepare() {}, setPointer() {}, unmount() { mountedFor = null; },
  mount(_page: HTMLElement, direction: TurnDirection) { mountedFor = direction; mounts.push(direction); },
  apply(_progress: number, _angle: number, direction: TurnDirection) { frames.push(direction); if (direction !== mountedFor) mismatched++; },
};
const reset = () => { frames.length = 0; commits.length = 0; mounts.length = 0; mismatched = 0; };
const classes = new Set<string>(["reflow-sheet"]);
const page = { clientWidth: 400, clientHeight: 700, isConnected: true, nextElementSibling: null, previousElementSibling: null,
  classList: { add: (...names: string[]) => names.forEach(name => classes.add(name)), remove: (...names: string[]) => names.forEach(name => classes.delete(name)), toggle: () => undefined, contains: (name: string) => classes.has(name) },
  style: { setProperty() {}, removeProperty() {} }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 700 }) } as unknown as HTMLElement;
const shadows = { render() {}, clear() {} };
Object.assign(globalThis, { requestAnimationFrame: (run: () => void) => setTimeout(() => run(), 1) as unknown as number, cancelAnimationFrame: (id: number) => clearTimeout(id) });
/** One display frame: on the phone each move is drawn before the next one arrives. */
const frame = () => new Promise(resolve => setTimeout(resolve, 5));
const engine = () => new PageTurnEngine(page, null, direction => commits.push(direction), undefined, shadows as never, undefined, { mounted: false, mount() {}, unmount() {}, apply() {} } as never, flexible as never);

it("voltando: o dedo recua um pouco no meio do gesto - nenhum quadro é desenhado para a direção oposta", async () => {
  reset();
  const turn = engine();
  // A swipe to the right (back), recognised at +10 px; the thumb wavers back past where it started, then flicks on.
  assert.ok(turn.begin(100, 0, -1, 300));
  for (const [x, t] of [[110, 16], [104, 32], [98, 48], [100, 64], [140, 80], [260, 96]] as const) { turn.move(x, t, 300); await frame(); }
  await new Promise(resolve => setTimeout(resolve, 20));
  await turn.end(300, 112, 300);
  assert.ok(frames.length > 3);
  assert.deepEqual([...new Set(frames)], [-1], "every frame drawn going back");
  assert.equal(mismatched, 0);
  assert.deepEqual(commits, [-1], "and the turn lands going back");
});

it("avançando rápido: um toque sem deslocamento no meio não vira a folha ao contrário", async () => {
  reset();
  const turn = engine();
  assert.ok(turn.begin(300, 0, 1, 300));
  // A quick flick to the left; one sample lands exactly back on the start (deltaX 0).
  for (const [x, t] of [[290, 8], [300, 16], [220, 24], [120, 32]] as const) { turn.move(x, t, 300); await frame(); }
  await new Promise(resolve => setTimeout(resolve, 20));
  await turn.end(80, 40, 300);
  assert.deepEqual([...new Set(frames)], [1]);
  assert.equal(mismatched, 0);
  assert.deepEqual(commits, [1]);
});

it("o dedo começa para um lado e logo cruza para o outro: a folha é montada de novo para o lado certo, nunca desenhada com as texturas do outro", async () => {
  reset();
  const turn = engine();
  assert.ok(turn.begin(100, 0, -1, 300));
  // Barely right (+25 px), then the thumb goes decidedly left: a turn forward.
  for (const [x, t] of [[125, 50], [90, 150], [-160, 300]] as const) { turn.move(x, t, 300); await frame(); }
  await turn.end(-160, 320, 300);
  assert.deepEqual(mounts, [-1, 1], "mounted going back, then again going forward");
  assert.equal(mismatched, 0, "no frame drawn for a direction its leaf was not mounted for");
  assert.deepEqual(commits, [1], "the turn follows the finger, as it always did");
});

it("depois que a folha já se moveu, voltar o dedo só a devolve: não troca de página nem de lado", async () => {
  reset();
  const turn = engine();
  assert.ok(turn.begin(100, 0, -1, 300));
  for (const [x, t] of [[180, 60], [240, 140], [120, 260], [70, 380]] as const) { turn.move(x, t, 300); await frame(); }
  await turn.end(70, 600, 300);
  assert.deepEqual(mounts, [-1]); assert.equal(mismatched, 0); assert.deepEqual(commits, []);
});

it("enquanto a folha 3D ainda não carregou, o verso espelhado em DOM não aparece no plano da página", () => {
  const css = readFileSync("src/styles/reader.css", "utf8");
  assert.match(css, /\.reflow-sheet\.page-turn-active:not\(\.reflow-sheet--cover\):not\(\.page-turn-flexible-ready\)>\.page-turn-verso/);
  assert.match(css, /\.open-book-page\.page-turn-active:not\(\.open-book-page--cover\):not\(\.page-turn-flexible-ready\)>\.page-turn-verso\{display:none!important\}/);
});
