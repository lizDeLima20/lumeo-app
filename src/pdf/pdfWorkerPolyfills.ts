/*
 * PDF.js runs its parser in a worker, a context of its own: the polyfills of vite.config.ts and of
 * PDF.js's legacy main build never reach it. Its worker still calls APIs newer than many Android
 * WebViews (Promise.withResolvers is Chromium 119; others later), and failed there with
 * "Promise.withResolvers is not a function", so every PDF was "invalid or corrupt". Each one is
 * defined only where it is missing, following its specification.
 */
type Writable = Record<string, unknown>;
const define = (target: object, name: string, value: unknown): void => {
  if (!(name in target)) Object.defineProperty(target, name, { value, configurable: true, writable: true });
};

define(Promise, "withResolvers", function withResolvers<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void, reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
});
define(Promise, "try", function attempt<T>(callback: (...args: unknown[]) => T | PromiseLike<T>, ...args: unknown[]) {
  return new Promise<T>(resolve => resolve(callback(...args)));
});

if (typeof (globalThis as Writable).Iterator === "undefined") {
  const prototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
  const Iterator = function Iterator() { /* abstract */ } as unknown as Writable;
  Iterator.prototype = prototype;
  (globalThis as Writable).Iterator = Iterator;
}

for (const MapLike of [Map, WeakMap] as unknown as Array<{ prototype: { has(key: unknown): boolean; get(key: unknown): unknown; set(key: unknown, value: unknown): unknown } }>) {
  define(MapLike.prototype, "getOrInsert", function getOrInsert(this: Map<unknown, unknown>, key: unknown, value: unknown) {
    if (!this.has(key)) this.set(key, value);
    return this.get(key);
  });
  define(MapLike.prototype, "getOrInsertComputed", function getOrInsertComputed(this: Map<unknown, unknown>, key: unknown, compute: (key: unknown) => unknown) {
    if (!this.has(key)) this.set(key, compute(key));
    return this.get(key);
  });
}

define(Math, "sumPrecise", function sumPrecise(values: Iterable<number>) {
  // Neumaier's compensated sum: exact enough for the sizes and coordinates PDF.js adds.
  let sum = 0, compensation = 0, any = false;
  for (const value of values) {
    any = true;
    const next = sum + value;
    compensation += Math.abs(sum) >= Math.abs(value) ? (sum - next) + value : (value - next) + sum;
    sum = next;
  }
  return any ? sum + compensation : -0;
});

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
define(Uint8Array, "fromBase64", function fromBase64(text: string, options?: { alphabet?: "base64" | "base64url" }) {
  let clean = String(text).replace(/[\t\n\f\r ]/g, "");
  if (options?.alphabet === "base64url") clean = clean.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, "="));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
});
define(Uint8Array.prototype, "toBase64", function toBase64(this: Uint8Array, options?: { alphabet?: "base64" | "base64url"; omitPadding?: boolean }) {
  let text = "";
  for (let index = 0; index < this.length; index += 3) {
    const a = this[index]!, b = this[index + 1], c = this[index + 2];
    text += BASE64[a >> 2]! + BASE64[((a & 3) << 4) | ((b ?? 0) >> 4)]!
      + (b === undefined ? "=" : BASE64[((b & 15) << 2) | ((c ?? 0) >> 6)]!) + (c === undefined ? "=" : BASE64[c & 63]!);
  }
  if (options?.alphabet === "base64url") text = text.replace(/\+/g, "-").replace(/\//g, "_");
  return options?.omitPadding ? text.replace(/=+$/, "") : text;
});
define(Uint8Array, "fromHex", function fromHex(text: string) {
  const bytes = new Uint8Array(text.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(text.slice(index * 2, index * 2 + 2), 16);
  return bytes;
});
define(Uint8Array.prototype, "toHex", function toHex(this: Uint8Array) {
  return Array.from(this, byte => byte.toString(16).padStart(2, "0")).join("");
});
define(Array.prototype, "at", function at(this: unknown[], index: number) {
  const length = this.length >>> 0, position = Math.trunc(Number(index)) || 0, target = position < 0 ? length + position : position;
  return target < 0 || target >= length ? undefined : this[target];
});
// "for await" over a ReadableStream (Chromium 124).
if (typeof ReadableStream !== "undefined" && !(Symbol.asyncIterator in ReadableStream.prototype)) {
  const values = function values(this: ReadableStream, options?: { preventCancel?: boolean }) {
    const reader = this.getReader();
    return {
      next: () => reader.read(),
      return: async (value?: unknown) => { if (!options?.preventCancel) await reader.cancel(value); reader.releaseLock(); return { done: true, value }; },
      [Symbol.asyncIterator]() { return this; },
    };
  };
  define(ReadableStream.prototype, "values", values);
  define(ReadableStream.prototype, Symbol.asyncIterator as unknown as string, values);
}
