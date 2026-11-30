// The gold PREMIUM mark where it lives: the real header, the real book reader's controls (with the Pomodoro
// chip, closed or opened) or the comic reader's buttons. ?screen=header|reader|comic&premium=1&pomodoro=open
import { I18nManager, type SupportedLocale } from "../../src/i18n/I18nManager";
import { HeaderView } from "../../src/views/HeaderView";
import { ReaderToolbar } from "../../src/views/ReaderToolbar";
import { premiumBadge } from "../../src/components/PremiumBadge";

const params = new URLSearchParams(location.search), screen = params.get("screen") ?? "header";
await I18nManager.shared.setLocale((params.get("lang") ?? "pt-BR") as SupportedLocale).catch(() => undefined);
document.documentElement.dataset.theme = params.get("theme") ?? "light";
// The state the server validated: active shows the mark; free, unknown or expired never do.
document.documentElement.dataset.premium = params.get("premium") === "1" ? "active" : "inactive";
const app = document.getElementById("app")!;
if (screen === "header") new HeaderView(() => undefined, true, "Ana", () => undefined, true, () => undefined, { name: "Ana Souza", email: "ana@example.com" }).mount(document.getElementById("app-header")!);
if (screen === "reader") {
  const reader = document.createElement("div"); reader.className = "reader"; app.append(reader);
  const actions = new Proxy({}, { get: () => () => undefined }) as never;
  reader.append(new ReaderToolbar("Livro de teste", actions).render());
  // The Pomodoro chip as ReaderPomodoroView draws it, closed (a small timer) or opened.
  const chip = document.createElement("div"); chip.className = `reader-pomodoro-chip${params.get("pomodoro") === "open" ? " reader-pomodoro-chip--expanded" : ""}`;
  const expand = document.createElement("button"); expand.className = "reader-pomodoro-chip__expand"; expand.innerHTML = '<span class="reader-pomodoro-chip__icon">⏱</span><span class="reader-pomodoro-chip__time">24:59 · Foco</span>';
  chip.append(expand); reader.append(chip);
}
if (screen === "comic") {
  const reader = document.createElement("div"); reader.className = "comic-reader"; app.append(reader);
  const button = (label: string, className: string) => { const value = document.createElement("button"); value.className = className; value.textContent = label; return value; };
  // The comic reader's chrome(): the same classes, in the same order.
  reader.append(button("‹", "comic-fab comic-fab--back"), premiumBadge("comic"), button("☾", "comic-fab comic-fab--theme"), button("⚙", "comic-fab comic-fab--settings"));
}
(window as unknown as { layoutReady: boolean }).layoutReady = true;
