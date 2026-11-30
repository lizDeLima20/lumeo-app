import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* Seen on Android 9: "Excluir livro" removed the book, but the shelf kept showing it until the
 * person left and came back; and the confirmation toast was Portuguese in every language. */
it("a book deleted from its shelf disappears from it at once", () => {
  assert.match(readFileSync("src/core/App.ts", "utf8"), /\(bookId\) => void this\.deleteBook\(bookId, false\)\.then\(\(\) => this\.router\.refresh\(\)\)/);
});

it("the app's own notices go through the translations, never fixed Portuguese", () => {
  assert.doesNotMatch(readFileSync("src/core/App.ts", "utf8"), /showToast\("[^"]*"\)/);
});
