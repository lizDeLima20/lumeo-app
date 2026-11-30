import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* "Minha Biblioteca": shelves closer together, each named by a small golden plate on its board's front
 * edge instead of a heading above it. Measured in Chrome by scripts/check-shelves-layout.mjs. */
const genre = readFileSync("src/components/GenreShelf.ts", "utf8"), comics = readFileSync("src/components/ComicGenreShelf.ts", "utf8");
const css = readFileSync("src/styles/book-physical.css", "utf8");

it("o nome da prateleira é a plaquinha na tábua, e continua sendo o botão que abre o gênero e renomeia", () => {
  assert.match(genre, /heading\.addEventListener\("click", \(\) => this\.onGenreOpen\(this\.genre\.id\)\); bindShelfRename\(heading, this\.genre, this\.onRename\);/);
  assert.match(genre, /shelfPlaque\(heading, this\.genre\.name, I18nManager\.shared\.plural\("format\.books", this\.books\.length\)\);/);
  assert.match(genre, /section\.append\(onShelfBoard\(new BookShelf\(/);
  assert.doesNotMatch(genre, /section\.append\(heading, count,/, "no separate heading line any more");
});

it("HQs: cada coleção (Marvel, DC, Vingadores) tem a sua plaquinha; a do gênero fica na primeira tábua", () => {
  assert.match(comics, /shelfPlaque\(heading, this\.genre\.name, count, single \? "center" : "start"\);/);
  assert.match(comics, /plates\.push\(shelfPlaque\(title, row\.title, undefined, "end"\)\)/);
  assert.match(comics, /const plates: HTMLElement\[\] = index === 0 \? \[heading\] : \[\];/);
  // The names are the real ones: the genre's and its collections' own titles.
  assert.doesNotMatch(comics, /shelfPlaque\([^)]*"[A-Z][a-z]+"/);
});

it("prateleiras mais próximas sem mudar o tamanho dos livros nem a folga do destaque", () => {
  assert.match(css, /\.library>\.genre-shelf\+\.genre-shelf\{margin-top:-2\.5rem\}/);
  assert.match(css, /\.shelf-stage:has\(\.book-3d--physical\)\{--shelf-board-bottom:1\.3rem;--shelf-board-front:1\.9rem;padding-bottom:1rem\}/);
  assert.match(css, /\.shelf-stage:has\(\.book-3d--physical\) \.shelf-board\{bottom:var\(--shelf-board-bottom\)\}/);
  // Untouched: book sizes and the room the focused book rises into.
  assert.match(css, /\.shelf-stage:has\(\.book-3d--physical\) \.book-shelf__viewport\{padding-top:2\.05rem;/);
  assert.match(css, /--physical-height:14\.9rem;/);
  // The plate sits on the board's front edge, above the track so it can be tapped, and never wraps.
  assert.match(css, /\.shelf-stage \.shelf-plaque\{position:absolute;z-index:6;bottom:calc\(var\(--shelf-board-bottom\) \+ var\(--shelf-board-front\) \/ 2\);/);
  assert.match(css, /white-space:nowrap;pointer-events:auto\}/);
});
