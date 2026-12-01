// Lumeo's public home page (home.html): the visitor's language when the address names none, and
// the installed web app (standalone) going straight to the library instead of this page.
(() => {
  // Only at the root: /sobre stays readable from inside the installed app.
  if (window.location.pathname === "/" && window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) { window.location.replace("/library"); return; }
  const known = ["pt-BR", "pt-PT", "en", "es"];
  if (known.includes(window.location.hash.slice(1))) return;
  const language = (navigator.languages && navigator.languages[0]) || navigator.language || "pt-BR";
  const lower = language.toLowerCase();
  const chosen = lower === "pt-pt" || lower.startsWith("pt-pt") ? "pt-PT" : lower.startsWith("pt") ? "pt-BR" : lower.startsWith("es") ? "es" : lower.startsWith("en") ? "en" : "pt-BR";
  if (chosen !== "pt-BR") window.location.replace(`#${chosen}`);
})();
