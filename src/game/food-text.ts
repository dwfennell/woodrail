import { CARGO, GOODS_ICON, goodsName, type CargoKind } from "../economy/cargo";
import { mid, tr } from "../i18n";
import { FULL_PAY, STAPLES } from "./towns";

/**
 * The News's milestone for the first of a good towns always buy (`STAPLES`: milk, bread, fruit, juice…) any town has
 * had: "First milk! 🥛 Ashby buys it", or null (not such a good, or not the first). `total` is how much of it every town has had in
 * all, this delivery's `n` included: the first is when they're the same. Worked out from the economy's totals (saved
 * with the world), so a reload never says it twice.
 */
export function firstFoodNews(kind: CargoKind, n: number, total: number, town: string): string | null {
  if (!STAPLES.has(kind) || n <= 0 || total !== n) return null;
  const x = { good: mid(goodsName(kind)), icon: GOODS_ICON[kind], town };
  const full = FULL_PAY.has(kind);
  // (Bricks and cars are counted things: "buys them".)
  if (CARGO[kind].label.endsWith("s")) return full ? tr("First {good}! {icon} {town} buys them at full pay", x) : tr("First {good}! {icon} {town} buys them", x);
  return full ? tr("First {good}! {icon} {town} buys it at full pay", x) : tr("First {good}! {icon} {town} buys it", x);
}
