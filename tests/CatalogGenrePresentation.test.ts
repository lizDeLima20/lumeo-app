import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("separação entre catálogo oficial e categorias pessoais", () => {
  it("o Explore recebe filtros somente da resposta remota do catálogo", () => {
    const source = readFileSync("src/views/CatalogExplorerView.ts", "utf8");
    assert.match(source, /page\.genres\?\.forEach\(\(genre\) => this\.addCatalogGenre/);
    assert.doesNotMatch(source, /this\.state\.genres\.forEach\(\(value\) => addGenre/);
    assert.doesNotMatch(source, /addGenre\("sem-genero"/);
    assert.doesNotMatch(source, /catalog__section--unclassified/);
  });

  it("o onboarding não semeia nem exige gêneros oficiais", () => {
    const source = readFileSync("src/views/OnboardingView.ts", "utf8");
    assert.doesNotMatch(source, /SUGGESTED_GENRES|genre-picker|genre-checklist|Escolha pelo menos um gênero/);
    assert.match(source, /this\.state\.onboardingCompleted = true/);
    assert.match(source, /this\.languageSelector\(\), this\.themeSelector\(\), complete/);
  });
});

describe("controles sempre acessíveis no catálogo", () => {
  it("mantém busca e gêneros no fluxo existente de filtro remoto", () => {
    const source = readFileSync("src/views/CatalogExplorerView.ts", "utf8");
    assert.match(source, /genreNavigation\.append\(previousGenres, genres, nextGenres\); controls\.append\(search, genreNavigation\)/);
    assert.match(source, /this\.load\(search\.value, this\.selectedGenre, more\)/);
    assert.match(source, /this\.enableGenreDrag\(genres\)/);
    assert.match(source, /container\.scrollLeft = startScroll - delta/);
    assert.match(source, /container\.scrollBy\(\{/);
    assert.match(source, /previous\.disabled = container\.scrollLeft <= 1/);
  });

  it("fixa apenas os controles abaixo da header e mantém swipe horizontal touch", () => {
    const styles = readFileSync("src/styles/catalog.css", "utf8");
    assert.match(styles, /\.catalog__controls\{position:sticky;top:4\.25rem/);
    assert.match(styles, /@media\(max-width:63\.99rem\)\{\.catalog__controls\{top:5\.35rem\}\}/);
    assert.match(styles, /\.catalog__genre-carousel\{[^}]*touch-action:pan-x/);
  });
  it("amplia apenas Explorar no desktop e mantém o layout móvel intacto", () => {
    const source = readFileSync("src/views/CatalogExplorerView.ts", "utf8");
    const styles = readFileSync("src/styles/catalog.css", "utf8");
    assert.match(source, /catalog catalog--explore page-shell/);
    assert.match(styles, /\.catalog__genre-navigation\{display:contents\}\.catalog__genre-arrow\{display:none\}/);
    assert.match(styles, /@media\(min-width:64rem\)/);
    assert.match(styles, /\.catalog--explore\.page-shell\{width:min\(calc\(100% - 3rem\),112rem\)\}/);
    assert.match(styles, /grid-template-columns:repeat\(auto-fill,minmax\(10\.25rem,1fr\)\)/);
    assert.match(styles, /\.catalog--explore \.catalog__genre-arrow:disabled\{visibility:hidden;pointer-events:none\}/);
  });
  it("inclui busca e seletor horizontal de gêneros na página de HQs, sem botão Voltar", () => {
    const source = readFileSync("src/views/DriveCollectionGenreView.ts", "utf8");
    assert.match(source, /ui\.catalog\.search/);
    assert.match(source, /ui\.catalog\.allGenres/);
    assert.match(source, /page\.genres\?\.forEach/);
    assert.match(source, /collections\.forEach\(collection => this\.addGenre/);
    assert.match(source, /private async search\(raw: string\)/);
    assert.match(source, /listing\.entries\.filter\(entry => entry\.kind === "folder"\)/);
    assert.doesNotMatch(source, /ui\.common\.back/);
  });

  it("reduz levemente as capas do catálogo e usa o rótulo curto", () => {
    const catalogStyles = readFileSync("src/styles/catalog.css", "utf8");
    const collectionStyles = readFileSync("src/styles/collections.css", "utf8");
    const pt = readFileSync("src/i18n/locales/pt-BR.ts", "utf8");
    // Since 025e9e1/3159b55 the covers are reduced through their frame, only in Explorar (the personal Drive library).
    assert.match(catalogStyles, /\.catalog\.personal-drive-library \.catalog-card__cover-frame\{width:92%;justify-self:center\}/);
    assert.match(collectionStyles, /\.drive-comic-card__cover \{ width: 92%; justify-self: center; \}/);
    assert.match(pt, /"catalog\.findBook": "Buscar"/);
  });

  it("pesquisar dentro de uma coleção realmente esconde as seções não filtradas", () => {
    // drive-collection-genre__sections sets its own `display: grid`, which otherwise wins
    // over the browser's default `[hidden] { display: none }` - search() correctly set the
    // hidden attribute, but the section stayed rendered (just pushed below the real results)
    // until this rule restated display:none for the [hidden] case explicitly.
    const collectionStyles = readFileSync("src/styles/collections.css", "utf8");
    assert.match(collectionStyles, /\.drive-collection-genre__sections\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
  });
});
