import assert from "node:assert/strict";
import { it } from "node:test";
import type { AudiobookAccessCheck, ChapterRelease } from "../src/audiobooks/AudiobookAccess";
import type { AudiobookChapter } from "../src/audiobooks/AudiobookLibrary";
import type { NativeAudiobookItem, NativeAudiobookState } from "../src/audiobooks/NativeAudiobook";
import { AudiobookPlayer, type AudiobookContents, type NativeAudiobookPlayer } from "../src/audiobooks/AudiobookPlayer";
import { GoogleDriveLibraryService } from "../src/external/GoogleDriveLibraryService";

/* The audiobook player across folders and the per-chapter video rule, with the native player faked as in
 * AudiobookNativePlayer.test.ts: what the native player is given, what happens at the end of a chapter, at
 * the end of what may play in a row, and past the last chapter of a folder. */
class FakeAudio extends EventTarget { preload = ""; src = ""; currentTime = 0; duration = NaN; playbackRate = 1; pause(): void {} load(): void {} play(): Promise<void> { return Promise.resolve(); } removeAttribute(): void { this.src = ""; } }
const screen = new EventTarget() as EventTarget & { visibilityState: string };
screen.visibilityState = "visible";
Object.assign(globalThis, { Audio: FakeAudio, window: globalThis, document: screen });

const chapter = (folder: string, n: number): AudiobookChapter => ({ id: `audio:s:${folder}${n}`, sourceId: "s", fileId: `f${folder}${n}`, name: `${n}.mp3`, title: `${folder} ${n}`, mimeType: "audio/mpeg", collection: "Curso", folderPath: [], folderIds: [`F${folder}`] });
const root = [1, 2, 3].map(n => chapter("R", n)), folder1 = [1, 2].map(n => chapter("A", n)), folder2 = [1, 2].map(n => chapter("B", n));

function idle(): NativeAudiobookState { return { id: null, chapter: null, index: -1, count: 0, playing: false, playWhenReady: false, buffering: false, ended: false, idle: true, positionMs: 0, durationMs: 0, speed: 1, cachedPercent: -1 }; }
function nativeFake() {
  const calls: Array<[string, unknown?]> = []; let listener: ((state: NativeAudiobookState) => void) | null = null; let current = idle();
  const answer = (name: string, args?: unknown) => { calls.push([name, args]); return Promise.resolve(current); };
  const native: NativeAudiobookPlayer = {
    open: options => answer("open", options), play: () => answer("play"), pause: () => answer("pause"), next: () => answer("next"), previous: () => answer("previous"),
    seekTo: options => answer("seekTo", options), seekBy: options => answer("seekBy", options), setSpeed: options => answer("setSpeed", options), getState: () => Promise.resolve(current),
    addListener: (_event, value) => { listener = value; return Promise.resolve({ remove: () => Promise.resolve() }); },
  };
  const opened = () => calls.filter(([name]) => name === "open").map(([, options]) => (options as { items: NativeAudiobookItem[] }).items.map(item => item.id));
  return { native, calls, opened, emit: (state: Partial<NativeAudiobookState>) => { current = { ...current, ...state }; listener?.(current); } };
}
/** The rule as the player sees it: chapters released, a balance, and what was asked. */
function rule(options: { released?: string[]; balance?: number; answer?: "watch" | "later" } = {}) {
  const released = new Set(options.released ?? []), log: string[] = []; let balance = options.balance ?? 0;
  const access: AudiobookAccessCheck = {
    open: async (item, { automatic } = {}): Promise<ChapterRelease> => {
      log.push(`open:${item.title}${automatic ? ":auto" : ""}`);
      if (released.has(item.id)) return { allowed: true, done: async () => undefined };
      if (balance > 0) { balance--; return { allowed: true, done: async started => { if (started) released.add(item.id); else balance++; } }; }
      if (automatic && screen.visibilityState === "hidden") return { allowed: false, deferred: true, done: async () => undefined };
      log.push(`ask:${item.title}`);
      if (options.answer === "later") return { allowed: false, done: async () => undefined };
      balance += 2; return { allowed: true, done: async started => { if (started) released.add(item.id); } };
    },
    playable: async (queue, from) => { let count = 1, left = balance; for (let at = from + 1; at < queue.length; at++) { if (released.has(queue[at]!.id)) { count++; continue; } if (left < 1) break; left--; count++; } return count; },
    claim: async item => { log.push(`claim:${item.title}`); if (released.has(item.id)) return true; if (balance < 1) return false; balance--; released.add(item.id); return true; },
  };
  return { access, log, released };
}
const contents = (): AudiobookContents => ({
  after: async item => item.title.startsWith("R") ? { chapter: folder1[0]!, queue: folder1, title: "Pasta 1" } : item.title.startsWith("A") ? { chapter: folder2[0]!, queue: folder2, title: "Pasta 2" } : null,
  before: async item => item.title.startsWith("A") ? { chapter: root[2]!, queue: root, title: "Curso" } : item.title.startsWith("B") ? { chapter: folder1[1]!, queue: folder1, title: "Pasta 1" } : null,
});
const drive = () => new GoogleDriveLibraryService("", undefined, "public-key", () => Promise.resolve({ packageName: "com.lumeo.reader", sha1: "aa:".repeat(19) + "aa" }));
const progress = { get: () => Promise.resolve(null), save: () => Promise.resolve(), latest: () => Promise.resolve(null) };
const make = (fake: ReturnType<typeof nativeFake>, access: AudiobookAccessCheck | null) => { const value = new AudiobookPlayer(drive(), { get: () => Promise.resolve(null), save: () => Promise.resolve() } as never, progress as never, fake.native); value.access = access; value.contents = contents(); return value; };
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

it("o player nativo recebe só os capítulos que podem tocar em sequência; o avanço sozinho libera sem perguntar", async () => {
  const fake = nativeFake(), limits = rule({ released: [root[0]!.id], balance: 1 }), player = make(fake, limits.access);
  await player.play(root[0]!, root);
  assert.deepEqual(fake.opened().at(-1), [root[0]!.id, root[1]!.id], "chapter 1 (released) and 2 (the balance): it stops before 3");
  fake.emit({ id: root[1]!.id, chapter: JSON.stringify(root[1]), index: 1, count: 2, playing: true, playWhenReady: true, idle: false });
  await tick(5);
  assert.ok(limits.log.includes("claim:R 2") && !limits.log.some(entry => entry.startsWith("ask:")), "released without asking, never mid-chapter");
});

it("no fim do que podia tocar, pausa na transição e pergunta (com o app na tela); liberado, segue para o próximo", async () => {
  const fake = nativeFake(), limits = rule({ released: [root[0]!.id] }), player = make(fake, limits.access);
  await player.play(root[0]!, root);
  assert.deepEqual(fake.opened().at(-1), [root[0]!.id]);
  fake.emit({ id: root[0]!.id, chapter: JSON.stringify(root[0]), index: 0, count: 1, playing: false, ended: true, idle: false });
  await tick(700);
  assert.ok(limits.log.includes("open:R 2:auto") && limits.log.includes("ask:R 2"), "asked at the transition, not in the middle of R 1");
  assert.equal(fake.opened().at(-1)?.[1], root[1]!.id, "then R 2 plays (with what the video released)");
});

it("com a tela bloqueada ou o app em segundo plano, nada é perguntado nem tocado; ao voltar, pergunta", async () => {
  const fake = nativeFake(), limits = rule({ released: [root[0]!.id] }), player = make(fake, limits.access);
  await player.play(root[0]!, root);
  screen.visibilityState = "hidden";
  fake.emit({ id: root[0]!.id, chapter: JSON.stringify(root[0]), index: 0, count: 1, playing: false, ended: true, idle: false });
  await tick(50);
  assert.ok(!limits.log.some(entry => entry.startsWith("ask:")), "nothing shown with the screen locked");
  assert.equal(fake.opened().length, 1, "nothing else plays");
  screen.visibilityState = "visible"; screen.dispatchEvent(new Event("visibilitychange"));
  await tick(700);
  assert.ok(limits.log.includes("ask:R 2"), "asked once the app is on screen again");
});

it("Avançar na última faixa de uma pasta vai para a próxima pasta com conteúdo; Voltar no início vai para a anterior", async () => {
  const fake = nativeFake(), player = make(fake, null);
  await player.play(root[2]!, root);
  fake.emit({ id: root[2]!.id, chapter: JSON.stringify(root[2]), index: 2, count: 3, playing: true, playWhenReady: true, idle: false, positionMs: 0 });
  await player.next(); await tick(700);
  assert.deepEqual(fake.opened().at(-1), folder1.map(item => item.id), "Pasta 1, its own chapters only (nothing duplicated)");
  fake.emit({ id: folder1[0]!.id, chapter: JSON.stringify(folder1[0]), index: 0, count: 2, playing: true, playWhenReady: true, idle: false, positionMs: 1000 });
  await player.previous(); await tick(700);
  assert.deepEqual(fake.opened().at(-1), root.map(item => item.id), "back to the course's own chapters");
  assert.equal((fake.calls.filter(([name]) => name === "open").at(-1)![1] as { index: number }).index, 2, "at the chapter heard last there");
});

it("dentro da pasta, Avançar e Voltar continuam como antes (o player nativo troca de faixa sozinho)", async () => {
  const fake = nativeFake(), player = make(fake, null);
  await player.play(root[0]!, root);
  fake.emit({ id: root[0]!.id, chapter: JSON.stringify(root[0]), index: 0, count: 3, playing: true, playWhenReady: true, idle: false, positionMs: 5000 });
  await player.next();
  assert.equal(fake.calls.at(-1)?.[0], "next");
  fake.emit({ id: root[1]!.id, chapter: JSON.stringify(root[1]), index: 1, count: 3, positionMs: 5000 });
  await player.previous();
  assert.equal(fake.calls.at(-1)?.[0], "previous");
  assert.equal(fake.opened().length, 1, "the queue was never reopened");
});
