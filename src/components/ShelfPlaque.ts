/**
 * The small golden plate on the front edge of a shelf's board that names it (a genre, a collection):
 * it replaces the heading that used to stand above each shelf. The plate is the genre's own button
 * when it opens the genre (and keeps its rename gesture); a collection's plate is a label.
 */
export function shelfPlaque(plate: HTMLElement, name: string, count?: string, place: "center" | "start" | "end" = "center"): HTMLElement {
  plate.classList.add("shelf-plaque", `shelf-plaque--${place}`);
  plate.replaceChildren();
  const label = document.createElement("span"); label.className = "shelf-plaque__name"; label.textContent = name; plate.append(label);
  if (count) { const amount = document.createElement("span"); amount.className = "shelf-plaque__count"; amount.textContent = count; plate.append(amount); }
  plate.title = count ? `${name} · ${count}` : name;
  return plate;
}

/** Puts plates on a shelf: they sit on its board's front edge (see .shelf-plaque in library.css). */
export function onShelfBoard(stage: HTMLElement, ...plates: HTMLElement[]): HTMLElement { stage.classList.add("shelf-stage--plaque"); stage.append(...plates); return stage; }
