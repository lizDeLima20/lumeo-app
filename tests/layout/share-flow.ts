// The share sheet's behaviour in real Chrome, with Android's answers simulated: failures keep the sheet
// open with a clear message, "Try again" repeats the same choice and app, nothing closes silently.
import "../../src/styles/variables.css";
import "../../src/styles/base.css";
import "../../src/styles/components.css";
import { I18nManager } from "../../src/i18n/I18nManager";
import type { ContentShareResult, ShareableContent, ShareTarget } from "../../src/services/ContentShare";
import { ShareSheet, type ShareSheetActions } from "../../src/views/ShareSheet";

const i18n = I18nManager.shared;
(i18n as unknown as { repository: unknown }).repository = { load: async () => "pt-BR", save: async () => undefined };
await i18n.initialize("pt-BR");
const drive: ShareableContent = { kind: "comic", id: "c1", title: "A Maldição do Homem-Coisa — Capítulo 02", origin: "drive", folder: { url: "https://drive.google.com/drive/folders/abc" } };
const device: ShareableContent = { kind: "book", id: "b1", title: "Boca do Inferno", origin: "device", folder: null };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const click = async (selector: string) => { const el = document.querySelector<HTMLElement>(selector); if (!el) throw new Error(`sem ${selector}`); el.click(); await sleep(30); };
const text = () => document.querySelector(".share-sheet")?.textContent ?? "";
const open = () => Boolean(document.querySelector(".share-sheet"));

async function scenario(name: string, content: ShareableContent, folder: ContentShareResult[], app: Array<"opened" | "failed" | "cancelled">, steps: (calls: string[]) => Promise<Record<string, unknown>>) {
  const calls: string[] = [];
  const actions: ShareSheetActions = {
    shareFolder: async (_c, target: ShareTarget) => { calls.push(`folder:${target}`); return folder.shift() ?? { outcome: "opened" }; },
    shareApp: async () => { calls.push("app"); return app.shift() ?? "opened"; },
    targets: async () => ({ whatsapp: true, email: false, sms: false }),
  };
  const sheet = new ShareSheet(content, actions); let outcome: string | null = null;
  void sheet.open().then(value => { outcome = value; });
  await sleep(30);
  const result = await steps(calls);
  await sleep(30);
  if (open()) sheet.finish("cancelled");
  return { name, calls, outcome, ...result };
}

const results = [];
results.push(await scenario("pasta falha e tenta de novo", drive, [{ outcome: "failed", step: "send", code: "NO_TARGET" }], [], async () => {
  const header = { kind: document.querySelector(".share-sheet__kind")?.textContent, title: document.querySelector(".share-sheet__title")?.textContent, choices: [...document.querySelectorAll<HTMLElement>("[data-choice]")].map(el => el.dataset.choice) };
  await click('[data-choice="folder"]'); await click('[data-confirm="yes"]'); await sleep(30); await click('[data-target="whatsapp"]'); await sleep(30);
  const afterFail = { stillOpen: open(), message: text(), hasRetry: Boolean(document.querySelector('[data-retry="yes"]')) };
  await click('[data-retry="yes"]'); await sleep(30);
  return { header, afterFail, closedAfterRetry: !open() };
}));
results.push(await scenario("pasta falha e escolhe outra opção", drive, [{ outcome: "failed", step: "send", code: "INVALID_SHARE" }], [], async () => {
  await click('[data-choice="folder"]'); await click('[data-confirm="yes"]'); await sleep(30); await click('[data-target="whatsapp"]'); await sleep(30);
  const afterFail = { stillOpen: open(), message: text() };
  await click(".share-sheet__error .button--secondary"); await sleep(30);
  return { afterFail, backToChoices: Boolean(document.querySelector('[data-choice="folder"]')) };
}));
results.push(await scenario("recomendar o Lumeo falha e tenta de novo", drive, [], ["failed", "opened"], async () => {
  await click('[data-choice="app"]'); await sleep(30);
  const afterFail = { stillOpen: open(), message: text() };
  await click('[data-retry="yes"]'); await sleep(30);
  return { afterFail, closedAfterRetry: !open() };
}));
results.push(await scenario("sucesso fecha a folha", drive, [], [], async () => {
  await click('[data-choice="folder"]'); await click('[data-confirm="yes"]'); await sleep(30); await click('[data-target="chooser"]'); await sleep(30);
  return { closed: !open() };
}));
results.push(await scenario("obra do celular: só o Lumeo, com o motivo", device, [], [], async () => {
  const choices = [...document.querySelectorAll<HTMLElement>("[data-choice]")].map(el => el.dataset.choice), note = document.querySelector(".share-sheet__note")?.textContent ?? "";
  await click('[data-choice="app"]'); await sleep(30);
  return { choices, note, closed: !open() };
}));
(window as unknown as { shareFlow: unknown }).shareFlow = results;
