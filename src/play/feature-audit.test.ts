import { describe, expect, it } from "vitest";
import { total } from "../economy/goods";
import { smileShare } from "../game/places";
import { townLevel, wantsWith } from "../game/towns";
import { ROAD_BONUS_EVERY } from "../game/town-life";

/**
 * Measurements for the feature audit (docs/agents/reports/2026-12-10-feature-audit.md): how much each growth
 * modifier changes the goods a town needs to reach each level. Pure arithmetic on the game's own tables, no play.
 *
 *   FEATURE_AUDIT=1 npx vitest run --silent=false src/play/feature-audit.test.ts
 */
const ENV: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** Goods (all kinds summed) a town must receive to reach `level` from a hamlet, with `smiles` and a bonus share that counts extra. */
function goodsTo(level: number, smiles = 0, bonus = 0): number {
  let n = 0;
  for (let k = 0; k < level; k++) n += total(wantsWith(k, smiles));
  return n / (1 + bonus);
}

describe.skipIf(!ENV.FEATURE_AUDIT)("feature audit: growth modifiers", () => {
  it("prints goods to each level with and without each modifier", () => {
    const rows: string[] = [];
    rows.push("level | name | wants this level | goods to reach | road (1 in 9 twice) | 1 smile | 4 smiles | 6 smiles | needs 1 (1/8) | needs 4 (4/8)");
    for (let L = 1; L <= 7; L++) {
      const base = goodsTo(L);
      const pct = (x: number) => `${Math.round(x)} (${Math.round((100 * (x - base)) / base)}%)`;
      rows.push(
        [L, townLevel(L).name, total(townLevel(L - 1).wants), Math.round(base), pct(goodsTo(L, 0, 1 / ROAD_BONUS_EVERY)), pct(goodsTo(L, 1)), pct(goodsTo(L, 4)), pct(goodsTo(L, 6)), pct(goodsTo(L, 0, 1 / 8)), pct(goodsTo(L, 0, 4 / 8))].join(" | "),
      );
    }
    console.log(`AUDIT_GROWTH\n${rows.join("\n")}`);
    // Goods one level asks for, with 0-6 smiles (each good rounded up, at least one: `wantsWith`).
    const per: string[] = ["growing out of | wants | 1 smile | 2 | 3 | 4 | 5 | 6"];
    for (let L = 2; L <= 7; L++) per.push([townLevel(L).name, ...[0, 1, 2, 3, 4, 5, 6].map((s) => total(wantsWith(L, s)))].join(" | "));
    console.log(`AUDIT_SMILES_PER_LEVEL\n${per.join("\n")}`);
    console.log(`AUDIT_SMILE_SHARE ${[0, 1, 2, 3, 4, 5, 6].map((s) => smileShare(s).toFixed(2)).join(" ")}`);
    expect(rows.length).toBe(8);
  });
});
