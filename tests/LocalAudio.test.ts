import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import type { NativeAudiobookItem, NativeAudiobookState } from "../src/audiobooks/NativeAudiobook";
import { AudiobookPlayer, type AudiobookPlayerState, type NativeAudiobookPlayer } from "../src/audiobooks/AudiobookPlayer";
import { LOCAL_AUDIO_SOURCE, chapterFromLocal, collectionsFromLocal, importSummary, type LocalAudioItem } from "../src/audiobooks/LocalAudioLibrary";
import { latestProgress, type AudiobookProgress } from "../src/repositories/AudiobookProgressRepository";

class FakeAudio extends EventTarget { preload = ""; src = ""; currentTime = 0; duration = NaN; playbackRate = 1; pause(): void {} load(): void {} play(): Promise<void> { return Promise.resolve(); } removeAttribute(): void {} }
Object.assign(globalThis, { Audio: FakeAudio, window: globalThis });

const item = (id: string, name: string, album = ""): LocalAudioItem => ({ id, name, album, size: 1000, durationMs: 60000, addedAt: 1, uri: `file:///data/no_backup/lumeo-local-audio/${id}.mp3` });
const tracks = [item("a", "02 - Capítulo dois.mp3"), item("b", "10 - Capítulo dez.mp3"), item("c", "1 - Capítulo um.mp3")];
const idle: NativeAudiobookState = { id: null, chapter: null, index: -1, count: 0, playing: false, playWhenReady: false, buffering: false, ended: false, idle: true, positionMs: 0, durationMs: 0, speed: 1, cachedPercent: 0 };

function setup(saved: AudiobookProgress[] = []) {
  const calls: Array<[string, unknown?]> = []; let listener: ((state: NativeAudiobookState) => void) | null = null; let current = idle;
  const answer = (name: string, args?: unknown) => { calls.push([name, args]); return Promise.resolve(current); };
  const native = { open: (o: unknown) => answer("open", o), play: () => answer("play"), pause: () => answer("pause"), next: () => answer("next"), previous: () => answer("previous"), stop: () => answer("stop"), seekTo: (o: unknown) => answer("seekTo", o), seekBy: (o: unknown) => answer("seekBy", o), setSpeed: (o: unknown) => answer("setSpeed", o), getState: () => Promise.resolve(current), savedPositions: () => Promise.resolve({ items: {} }), addListener: (_: string, value: (state: NativeAudiobookState) => void) => { listener = value; return Promise.resolve({ remove: () => Promise.resolve() }); } } as unknown as NativeAudiobookPlayer;
  const values = new Map(saved.map(value => [value.audiobookId, value]));
  const progress = { get: (id: string) => Promise.resolve(values.get(id) ?? null), save: (value: AudiobookProgress) => { values.set(value.audiobookId, value); return Promise.resolve(); }, latest: (ids?: ReadonlySet<string>) => Promise.resolve(latestProgress([...values.values()], ids)) };
  let driveAsked = 0;
  const drive = { mediaAccess: () => { driveAsked++; return Promise.reject(new Error("sem Drive")); }, downloadAudio: () => { driveAsked++; return Promise.reject(new Error("sem Drive")); }, privateSessionReady: false };
  const player = new AudiobookPlayer(drive as never, { get: () => Promise.resolve(null), put: () => Promise.resolve() } as never, progress as never, native);
  const states: AudiobookPlayerState[] = []; player.subscribe(state => states.push(state));
  return { player, calls, values, states, driveAsked: () => driveAsked, emit: (state: Partial<NativeAudiobookState>) => { current = { ...current, ...state }; listener?.(current); } };
}
const collection = collectionsFromLocal(tracks, "Meus áudios")[0]!;
const opened = (calls: Array<[string, unknown?]>) => calls.find(([name]) => name === "open")![1] as { items: NativeAudiobookItem[]; index: number; positionMs: number; headers: Record<string, string> };

it("os MP3 viram uma coleção em ordem natural; o álbum da etiqueta separa as coleções", () => {
  assert.equal(collection.title, "Meus áudios");
  assert.deepEqual(collection.chapters.map(chapter => chapter.title), ["1 - Capítulo um", "02 - Capítulo dois", "10 - Capítulo dez"]);
  const two = collectionsFromLocal([item("x", "x.mp3", "Dom Casmurro"), item("y", "y.mp3")], "Meus áudios");
  assert.deepEqual(two.map(value => value.title), ["Dom Casmurro", "Meus áudios"]);
  assert.equal(chapterFromLocal(tracks[0]!, "c").id, `audio:${LOCAL_AUDIO_SOURCE}:a`);
  for (const value of two) for (const chapter of value.chapters) assert.equal(chapter.sourceId, value.id, "o player acha a coleção do capítulo por este id");
});

it("toca do arquivo local, sem Drive, sem conexão e sem cabeçalhos", async () => {
  const { player, calls, driveAsked } = setup();
  await player.play(collection.chapters[1]!, collection.chapters);
  const open = opened(calls);
  assert.equal(driveAsked(), 0);
  assert.deepEqual(open.items.map(value => value.uri), ["file:///data/no_backup/lumeo-local-audio/c.mp3", "file:///data/no_backup/lumeo-local-audio/a.mp3", "file:///data/no_backup/lumeo-local-audio/b.mp3"]);
  assert.equal(open.index, 1); assert.deepEqual(open.headers, {}); assert.deepEqual(open.items[0]!.headers, {});
  assert.ok(calls.some(([name]) => name === "play"));
});

it("pausa, avança, retrocede e posiciona pelo mesmo player nativo", async () => {
  const { player, calls, emit } = setup();
  await player.play(collection.chapters[0]!, collection.chapters);
  emit({ id: collection.chapters[0]!.id, chapter: JSON.stringify(collection.chapters[0]), count: 3, index: 0, idle: false, playing: true, playWhenReady: true, positionMs: 5000, durationMs: 60000 });
  player.pause(); await player.next(); await player.previous(); player.seekBy(15); player.seekBy(-15); player.seek(30);
  const names = calls.map(([name]) => name);
  for (const name of ["pause", "next", "previous", "seekBy", "seekTo"]) assert.ok(names.includes(name), name);
});

it("retoma onde parou, mesmo depois de reabrir o app", async () => {
  const chapter = collection.chapters[0]!;
  const { player, calls } = setup([{ audiobookId: chapter.id, positionSeconds: 42, durationSeconds: 60, updatedAt: "2026-10-30T10:00:00.000Z" }]);
  await player.restore([collection.chapters]);
  await player.toggle(chapter, collection.chapters);
  assert.equal(opened(calls).positionMs, 42000);
});

it("a posição é guardada pelo id estável do arquivo", async () => {
  const { player, values, emit } = setup();
  const chapter = collection.chapters[0]!;
  await player.play(chapter, collection.chapters);
  emit({ id: chapter.id, chapter: JSON.stringify(chapter), count: 3, index: 0, idle: false, playing: true, playWhenReady: true, positionMs: 12000, durationMs: 60000 });
  emit({ playing: false, playWhenReady: false, positionMs: 13000 });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(values.get(chapter.id)?.positionSeconds, 13);
  assert.equal(chapter.id, `audio:local-audio:${tracks[2]!.id}`);
});

it("erro de leitura em arquivo local mostra o erro e nunca tenta baixar do Drive", async () => {
  const { player, driveAsked, emit, states } = setup();
  const chapter = collection.chapters[0]!;
  await player.play(chapter, collection.chapters);
  emit({ id: chapter.id, chapter: JSON.stringify(chapter), count: 3, index: 0, idle: false, error: "ERROR_CODE_PARSING_CONTAINER_MALFORMED" });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(driveAsked(), 0); assert.ok(states.at(-1)!.error);
});

it("remover um áudio da fila atual para o player e limpa a tela; de outra fila, não mexe", async () => {
  const { player, calls, states, emit } = setup();
  await player.play(collection.chapters[0]!, collection.chapters);
  await player.forget("audio:local-audio:outro");
  assert.equal(calls.some(([name]) => name === "stop"), false);
  await player.forget(collection.chapters[2]!.id);
  assert.ok(calls.some(([name]) => name === "stop")); assert.equal(states.at(-1)!.chapter, null);
  emit({ id: collection.chapters[0]!.id, chapter: JSON.stringify(collection.chapters[0]), count: 3, index: 0, idle: false, playing: false, positionMs: 5000, durationMs: 60000 });
  assert.equal(states.at(-1)!.chapter, null, "o último evento do player não traz de volta o que saiu");
});

it("o resultado diz quantos entraram e por que cada um ficou de fora", () => {
  const t = (key: string, parameters?: Readonly<Record<string, string | number>>) => `${key}:${parameters?.name ?? parameters?.count}`;
  assert.equal(importSummary({ cancelled: false, imported: [item("a", "a.mp3")], rejected: [{ name: "x.mp3", reason: "INVALID" }, { name: "y.mp3", reason: "NO_SPACE" }, { name: "z.mp3", reason: "DUPLICATE" }, { name: "w.mp3", reason: "FAILED" }] }, t as never),
    "audio.local.added:1 audio.local.invalid:x.mp3 audio.local.noSpace:y.mp3 audio.local.duplicate:z.mp3 audio.local.failed:w.mp3");
  assert.equal(importSummary({ cancelled: true, imported: [], rejected: [] }, t as never), "");
});

it("tocar MP3 local nunca passa por vídeo; importar entra na alternância das importações do aparelho", () => {
  // Playing, listing and deleting never touch a video (the player is not interrupted).
  for (const file of ["src/audiobooks/LocalAudioLibrary.ts", "src/views/AudiobooksView.ts", "src/views/AudiobookDeleteDialog.ts", "src/audiobooks/AudiobookPlayer.ts", "android/app/src/main/java/com/lumeo/reader/LocalAudioPlugin.java"]) assert.doesNotMatch(readFileSync(file, "utf8"), /RewardGate|showRewarded|reserveUsage/, file);
  // Importing from the phone takes its turn like any device import (1st with a video, 2nd free...), asked before the picker.
  const view = readFileSync("src/views/BookImportView.ts", "utf8");
  assert.match(view, /const turn = await RewardGate\.current\.hold\("local"\);\s+if \(!turn\) \{ audio\.disabled = false;/);
  assert.match(view, /if \(result\.imported\.length\) await turn\.commit\(\); else await turn\.release\(\);/);
});

it("não pede permissão de armazenamento: usa o seletor do sistema e a pasta privada do app", () => {
  const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8"), plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/LocalAudioPlugin.java", "utf8"), store = readFileSync("android/app/src/main/java/com/lumeo/reader/LocalAudioStore.java", "utf8");
  assert.doesNotMatch(manifest, /READ_MEDIA_AUDIO|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|MANAGE_EXTERNAL_STORAGE/);
  assert.match(plugin, /ACTION_OPEN_DOCUMENT/); assert.doesNotMatch(plugin, /requestPermission/);
  assert.match(store, /getNoBackupFilesDir/);
  assert.match(store, /Mp3Format\.isMp3/);
  assert.match(readFileSync("android/app/src/main/java/com/lumeo/reader/AudiobookPlaybackService.java", "utf8"), /playerDataSourceFactory/);
});

it("o modal de excluir ignora o dedo que o abriu; e segurar usa o mesmo tempo de renomear estante", () => {
  const dialog = readFileSync("src/views/AudiobookDeleteDialog.ts", "utf8");
  assert.match(dialog, /if \(!ready\(\)\) return; choice = value/);
  assert.match(dialog, /event\.target === dialog && ready\(\)/);
  assert.match(dialog, /"touchend", lifted/);
  const view = readFileSync("src/views/AudiobooksView.ts", "utf8");
  assert.ok((view.match(/bindLongPress\(/g) ?? []).length >= 3, "pasta, faixa da lista e faixa do player");
});
