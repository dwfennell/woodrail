/**
 * A train drawn small (shared by the line sheet's train rows and the depot card's "Lines here" rows): a strip of its
 * cars, each the tray's own little picture of its kind (`trainIcon`), with its load on a badge under it ("🪵3") or a
 * dim hole when it's empty. `fillStrip` changes only the badges that changed, so a row whose train loads and unloads is
 * said again in place, not built again; the pictures are drawn once per kind and kept as strings.
 */
import { carriesAny, carWords, loadBadge, type StripCar } from "../game/train-strip";
import { trainIcon } from "./icons";

const pictures = new Map<string, string>();
const picture = (kind: StripCar["kind"]): string => {
  let svg = pictures.get(kind);
  if (!svg) pictures.set(kind, (svg = trainIcon([kind])));
  return svg;
};

export interface StripOptions {
  /** At most this many cars drawn; more end in a "+n" (the rest still said in its label). */
  max?: number;
}

/** A strip of a train's cars and their loads. */
export function carStrip(cars: readonly StripCar[], opts: StripOptions = {}): HTMLElement {
  const strip = document.createElement("span");
  strip.className = "train-strip";
  fillStrip(strip, cars, opts);
  return strip;
}

/** Put `cars` in a strip made by `carStrip`: cars kept where their kind is the same, only changed badges written. */
export function fillStrip(strip: HTMLElement, cars: readonly StripCar[], opts: StripOptions = {}): void {
  const max = opts.max ?? cars.length;
  const shown = cars.length > max ? cars.slice(0, Math.max(1, max - 1)) : cars;
  const more = cars.length - shown.length;
  const label = cars.map(carWords).join(", ");
  if (strip.getAttribute("aria-label") !== label) strip.setAttribute("aria-label", label);
  strip.setAttribute("role", "img");
  const kids = strip.children;
  for (let i = 0; i < shown.length; i++) {
    const c = shown[i];
    let car = kids[i] as HTMLElement | undefined;
    if (!car || car.dataset.kind !== c.kind || car.classList.contains("ts-more")) {
      const made = document.createElement("span");
      made.className = "ts-car";
      made.dataset.kind = c.kind;
      const pic = document.createElement("span");
      pic.className = "ts-pic";
      pic.innerHTML = picture(c.kind);
      const badge = document.createElement("span");
      badge.className = "ts-load";
      made.append(pic, badge);
      if (car) strip.replaceChild(made, car);
      else strip.append(made);
      car = made;
    }
    const badge = car.lastElementChild as HTMLElement;
    const text = loadBadge(c);
    if (badge.textContent !== text) badge.textContent = text;
    const state = !carriesAny(c) ? "none" : c.count <= 0 ? "empty" : c.count >= c.room ? "full" : "some";
    if (car.dataset.load !== state) car.dataset.load = state;
  }
  // (Past the cars shown: a "+n" for the rest, then nothing.)
  let n = shown.length;
  if (more > 0) {
    let tail = kids[n] as HTMLElement | undefined;
    if (!tail || !tail.classList.contains("ts-more")) {
      const t = document.createElement("span");
      t.className = "ts-more";
      if (tail) strip.replaceChild(t, tail);
      else strip.append(t);
      tail = t;
    }
    if (tail.textContent !== `+${more}`) tail.textContent = `+${more}`;
    n++;
  }
  while (kids.length > n) strip.lastElementChild!.remove();
}

/** A train as a chip: its name, then its strip; `status` (one line) under them when given. */
export function trainChip(name: string, cars: readonly StripCar[], opts: StripOptions & { status?: string } = {}): HTMLElement {
  const chip = document.createElement("span");
  chip.className = "train-chip";
  const n = document.createElement("b");
  n.className = "tc-name";
  n.textContent = name;
  chip.append(n, carStrip(cars, opts));
  if (opts.status) {
    const s = document.createElement("span");
    s.className = "tc-status";
    s.textContent = opts.status;
    chip.append(s);
  }
  return chip;
}
