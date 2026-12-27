import { startSmall, tr, trn } from "../i18n";
import { capital, listed } from "../lib/words";
import type { PowerPlan } from "./power";

/**
 * The spark balance on the top bar (Game mode, once the map has made a spark): "⚡ 3/5", spare of made, and what a tap
 * on it says (where the sparks come from, what takes them). Spare is made less wanted, so it goes below 0 at a
 * shortfall ("⚡ −1/5", drawn red), and the sheet names what goes without: the last engines, masts and yards in line
 * (src/game/power.ts shares sparks out engines first, then masts, then yards).
 */

export interface SparkLine {
  readonly text: string;
  /** Said as a warning (a shortfall): stamped red. */
  readonly warn?: boolean;
}

export interface SparkView {
  /** Made less wanted: below 0 at a shortfall. */
  readonly spare: number;
  readonly made: number;
  /** Sparks short (0: enough). */
  readonly short: number;
  /** The chip's count: "3/5", "−1/5". */
  readonly label: string;
  /** The chip's title and spoken label. */
  readonly title: string;
  /** The sheet's lines, in order. */
  readonly lines: readonly SparkLine[];
  /** Everything above, as one string: the page is touched only when it changes. */
  readonly key: string;
}

export interface SparkNames {
  /** An electric engine's name, by car id ("" for none). */
  engine(carId: number): string;
  /** A yard's name, by depot id ("Sawmill"). */
  yard(depotId: number): string;
}

/** A minus sign, not a hyphen, before a count below 0. */
const signed = (n: number) => (n < 0 ? `−${-n}` : String(n));

/** "Pip, Bramble and 2 more": a few named, the rest counted. */
function some(names: string[]): string {
  if (names.length <= 2) return listed(names);
  return tr("{list} and {n} more", { list: names.slice(0, 2).join(", "), n: names.length - 2 });
}

/** What goes without a spark, in plain words: "Pip runs at steam speed", "the sawmill waits for a spark". */
export function starvedText(p: PowerPlan, names: SparkNames): string {
  const parts: string[] = [];
  const slow = p.engines.filter((id) => !p.enginesOn.has(id));
  if (slow.length > 0) {
    const named = slow.map((id) => names.engine(id)).filter((n) => n !== "");
    if (named.length === slow.length) parts.push(named.length === 1 ? tr("{engine} runs at steam speed", { engine: named[0] }) : tr("{engines} run at steam speed", { engines: some(named) }));
    else if (slow.length > 1) parts.push(tr("{n} electric engines run at steam speed", { n: slow.length }));
    else parts.push(p.engines.length === 1 ? tr("your electric engine runs at steam speed") : tr("the last electric engine runs at steam speed"));
  }
  const quiet = p.masts.length - p.mastsOn.size;
  if (quiet > 0) parts.push(trn(quiet, "a radio mast is quiet", "{n} radio masts are quiet"));
  const waiting = p.yards.filter((id) => !p.yardsOn.has(id));
  if (waiting.length > 0) {
    // (A yard's name keeps its town's capital: only its first letter is made small.)
    const yards = some(waiting.map((id) => tr("the {place}", { place: startSmall(names.yard(id)) })));
    parts.push(waiting.length === 1 ? tr("{yard} waits for a spark", { yard: yards }) : tr("{yards} wait for a spark", { yards }));
  }
  return capital(parts.join("; "));
}

/** The balance as the top bar shows it, and its sheet. */
export function sparkView(p: PowerPlan, names: SparkNames): SparkView {
  const wanted = p.engines.length + p.masts.length + p.yards.length;
  const spare = p.made - wanted;
  const short = Math.max(0, -spare);
  const label = `${signed(spare)}/${p.made}`;
  const lines: SparkLine[] = [];
  const from: string[] = [];
  if (p.fromCoal > 0)
    from.push(trn(p.stations, "{coal} from coal ({n} power station)", "{coal} from coal ({n} power stations)", { coal: p.fromCoal }));
  if (p.fromWind > 0)
    from.push(trn(p.turbines, "{wind} from the wind ({n} turbine)", "{wind} from the wind ({n} turbines)", { wind: p.fromWind }));
  lines.push({
    text:
      p.made === 0
        ? tr("⚡ No sparks made: bring coal to a power station")
        : trn(p.made, "⚡ {n} spark made: {from}", "⚡ {n} sparks made: {from}", { from: from.join(", ") }),
  });
  if (p.engines.length > 0) {
    const slow = p.engines.length - p.enginesOn.size;
    lines.push({
      text: slow > 0 ? tr("🚂 Electric engines: {n}, {slow} at steam speed", { n: p.engines.length, slow }) : tr("🚂 Electric engines: {n}, all powered", { n: p.engines.length }),
    });
  }
  if (p.masts.length > 0) {
    const quiet = p.masts.length - p.mastsOn.size;
    lines.push({
      text: quiet > 0 ? tr("⚡ Radio masts: {n}, {quiet} quiet", { n: p.masts.length, quiet }) : tr("⚡ Radio masts: {n}", { n: p.masts.length }),
    });
  }
  if (p.yards.length > 0) {
    const waiting = p.yards.length - p.yardsOn.size;
    lines.push({
      text: waiting > 0 ? tr("🏭 Powered yards: {n}, {waiting} waiting", { n: p.yardsOn.size, waiting }) : tr("🏭 Powered yards: {n}", { n: p.yardsOn.size }),
    });
  }
  if (short > 0)
    lines.push({
      text: trn(short, "{n} spark short. {what}.", "{n} sparks short. {what}.", { what: starvedText(p, names) }),
      warn: true,
    });
  else if (spare > 0)
    lines.push({
      text: tr("{n} spare: power a yard from its card to speed it up", { n: spare }),
    });
  else if (p.made > 0) lines.push({ text: tr("None spare: all in use") });
  const title =
    short > 0
      ? trn(short, "Sparks: {n} spark short", "Sparks: {n} sparks short")
      : tr("Sparks: {n} of {made} spare", { n: spare, made: p.made });
  const key = `${label}|${title}|${lines.map((l) => `${l.warn ? "!" : ""}${l.text}`).join("|")}`;
  return { spare, made: p.made, short, label, title, lines, key };
}
