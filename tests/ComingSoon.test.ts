import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { COMING_SOON_ROUTES, comingSoon } from "../src/features/ComingSoon";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";

/* Comunidade and Estúdio are in the app but not released: "Em breve" everywhere, nothing opens. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("Em breve: Comunidade e Estúdio", () => {
  it("todas as telas da Comunidade e do Estúdio estão fechadas; o resto do app não", () => {
    for (const route of ["community", "community-work", "community-author", "my-works", "community-moderation", "studio"] as const) assert.equal(comingSoon(route), true, route);
    for (const route of ["home", "library", "explore", "audiobooks", "import", "premium", "settings", "reader", "privacy"] as const) assert.equal(comingSoon(route), false, route);
    assert.equal(COMING_SOON_ROUTES.size, 6);
    assert.equal(comingSoon(undefined), false);
  });

  it("endereços diretos voltam ao Início; Início, menu e barra superior mostram 'Em breve' sem abrir", () => {
    assert.match(read("src/core/App.ts"), /private guardRoute\(route: RouteName\): RouteName \{\n.*\n\s+if \(comingSoon\(route\)\) route = "home";/);
    const home = read("src/views/HomeView.ts");
    assert.match(home, /if \(comingSoon\("community"\)\) \{[\s\S]*?button\.disabled = true;[\s\S]*?return card;\n\s+\}\n\s+heading\.addEventListener\("click", \(\) => community\.open\(\)\);/);
    for (const file of ["src/views/MobileNavigationDrawer.ts", "src/views/HeaderView.ts"]) assert.match(read(file), /if \(comingSoon\(item\.route\)\) \{[\s\S]*?aria-disabled[\s\S]*?community\.soon[\s\S]*?return button;\n\s+\}/, file);
  });

  it("o selo nos 4 idiomas", () => {
    assert.deepEqual([PT_BR, PT_PT, EN_US, ES].map(locale => (locale as Record<string, string>)["community.soon"]), ["Em breve", "Em breve", "Coming soon", "Próximamente"]);
  });

  it("nada do código da Comunidade ou do Estúdio foi apagado: liberar é tirar as rotas da lista", () => {
    const app = read("src/core/App.ts");
    for (const route of ["community", "community-work", "community-author", "my-works", "community-moderation", "studio"]) assert.match(app, new RegExp(`this\\.router\\.register\\("${route}"`), route);
  });
});
