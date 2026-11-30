import assert from "node:assert/strict";
import { it } from "node:test";
import { DialogRewardPrompts } from "../src/views/RewardPrompts";

/* The 10-link limit is shown over the Google Drive links manager, a modal <dialog>. "Seja Premium"
 * (and "Enviar do dispositivo") must close the modals still open before changing screen: a modal
 * stays in the top layer, so the new screen would open underneath it and the button would seem dead. */
function world(answer: "premium" | "local" | "close") {
  const log: string[] = [];
  const manager = { close: () => log.push("manager closed") };
  (globalThis as { document?: unknown }).document = { querySelectorAll: (selector: string) => selector === "dialog[open]" ? [manager] : [] };
  const prompts = new DialogRewardPrompts(() => log.push("premium screen"), () => log.push("import screen"));
  (prompts as unknown as { panel: () => Promise<string> }).panel = async () => answer;
  return { prompts, log };
}

it("limite de links: Seja Premium fecha o gerenciador de links e abre o Premium", async () => {
  const { prompts, log } = world("premium");
  await prompts.limitReached({ premium: false, linkLimit: 10 });
  assert.deepEqual(log, ["manager closed", "premium screen"]);
});

it("limite de links: enviar do dispositivo também sai do gerenciador antes de abrir a importação", async () => {
  const { prompts, log } = world("local");
  await prompts.limitReached({ premium: false, linkLimit: 10 });
  assert.deepEqual(log, ["manager closed", "import screen"]);
});

it("fechar o aviso (X) não fecha o gerenciador nem troca de tela", async () => {
  const { prompts, log } = world("close");
  await prompts.limitReached({ premium: false, linkLimit: 10 });
  assert.deepEqual(log, []);
});

it("o Premium pedido durante uma oferta de vídeo também sai dos modais", () => {
  const { prompts, log } = world("premium");
  prompts.openPremium();
  assert.deepEqual(log, ["manager closed", "premium screen"]);
});
