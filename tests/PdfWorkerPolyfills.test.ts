import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";

/* The polyfills run in a bare context, like an old WebView's worker, and must behave per spec. */
const code = transformSync(readFileSync("src/pdf/pdfWorkerPolyfills.ts", "utf8"), { loader: "ts", format: "cjs" }).code;
const bare = () => {
  const box: Record<string, unknown> = { atob, btoa, Symbol, Object, Array, Uint8Array, String, Number, Math: Object.create(Math), Promise: class extends Promise<unknown> {}, Map: class extends Map {}, WeakMap: class extends WeakMap {} };
  for (const key of ["withResolvers", "try"]) delete (box.Promise as Record<string, unknown>)[key];
  // A stream as old WebViews have it: readable, but not async-iterable.
  box.ReadableStream = class { private items = ["a", "b"]; getReader() { return { read: async () => this.items.length ? { done: false, value: this.items.shift() } : { done: true, value: undefined }, cancel: async () => undefined, releaseLock: () => undefined }; } };
  box.globalThis = box; runInNewContext("delete globalThis.Iterator", box); runInNewContext(code, box); box.iteratorType = runInNewContext("typeof Iterator", box); return box as unknown as { iteratorType: string; Promise: PromiseConstructor & { withResolvers<T>(): { promise: Promise<T>; resolve(value: T): void } ; try<T>(f: () => T): Promise<T> }; Map: MapConstructor; Math: Math & { sumPrecise(values: number[]): number }; Uint8Array: Uint8ArrayConstructor & { fromBase64(text: string): Uint8Array; fromHex(text: string): Uint8Array }; Iterator: unknown };
};

it("gives an old WebView's PDF.js worker the APIs it calls", async () => {
  const w = bare();
  const { promise, resolve } = w.Promise.withResolvers<number>(); resolve(7); assert.equal(await promise, 7);
  assert.equal(await w.Promise.try(() => 3), 3);
  assert.equal(w.iteratorType, "function");
  const map = new w.Map<string, number>() as Map<string, number> & { getOrInsertComputed(key: string, f: () => number): number };
  assert.equal(map.getOrInsertComputed("a", () => 1), 1); assert.equal(map.getOrInsertComputed("a", () => 2), 1);
  assert.equal(w.Math.sumPrecise([0.1, 0.2, 0.3]), 0.6);
  const bytes = w.Uint8Array.fromBase64("THVtZW8="); assert.equal(String.fromCharCode(...bytes), "Lumeo");
  assert.equal((bytes as Uint8Array & { toBase64(): string }).toBase64(), "THVtZW8=");
  assert.equal((w.Uint8Array.fromHex("0aff") as Uint8Array & { toHex(): string }).toHex(), "0aff");
  const read: string[] = []; for await (const chunk of new ((w as unknown as { ReadableStream: new () => AsyncIterable<string> }).ReadableStream)()) read.push(chunk);
  assert.deepEqual(read, ["a", "b"], "PDF.js reads text with for await over a stream");
});
