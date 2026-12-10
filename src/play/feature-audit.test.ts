import { describe, expect, it } from "vitest";
import { readMapText } from "../persist/bug-map";
import { PROGRESS_KEYS } from "../persist/save";
import { Progress } from "../game/progress";
import { townPlaces } from "../game/places";
import { loadBugMap } from "./bugmap";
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

const MAPS: Record<string, string> = {
  ...import.meta.glob("./bugmaps/reference/*.txt", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("./bugmaps/reports/*.txt", { query: "?raw", import: "default", eager: true }),
};

/**
 * Which features the players' saved Game maps in the repo use (most are the owner's): learned rows, places, grand
 * plans, roads' bonus, liveries, cabooses and other car kinds, industries by role.
 */
describe.skipIf(!ENV.FEATURE_AUDIT)("feature audit: what the saved Game maps use", () => {
  it("prints one AUDIT_MAP line a Game map and a tally", async () => {
    const tally = new Map<string, number>();
    const bump = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1);
    let n = 0;
    for (const [file, text] of Object.entries(MAPS)) {
      const copy = await readMapText(text);
      if (!copy || copy.mode !== "game") continue;
      const raw = copy.keys[PROGRESS_KEYS.progress];
      if (!raw) continue;
      const p = Progress.fromJSON(JSON.parse(raw));
      const { world: w } = await loadBugMap(text);
      n++;
      const roles = new Map<string, number>();
      for (const d of w.economy.allDepots()) roles.set(d.role, (roles.get(d.role) ?? 0) + 1);
      const cars = new Map<string, number>();
      let liveries = 0;
      for (const t of w.sim.trains())
        for (const c of t.cars) {
          cars.set(c.kind, (cars.get(c.kind) ?? 0) + 1);
          if (w.sim.liveryOf(c.id)) liveries++;
        }
      const places: string[] = [];
      for (const t of w.landscape.towns) places.push(...townPlaces(t));
      const roads = [...w.economy.roadGot.values()].filter((b) => total(b) > 0).length;
      const used = {
        caboose: (cars.get("caboose") ?? 0) > 0,
        places: places.length > 0,
        grand: w.economy.grandPlans.size > 0,
        roadBonus: roads > 0,
        liveries: liveries > 0,
        dairy: roles.has("dairy"),
        orchard: roles.has("orchard"),
        bakery: roles.has("bakery"),
        postoffice: roles.has("postoffice"),
        harbour: roles.has("harbour"),
      };
      for (const [k, v] of Object.entries(used)) if (v) bump(k);
      console.log(
        `AUDIT_MAP ${file.split("/").pop()} best ${p.bestLevel} learned ${p.learned.size} coins ${p.coins} towns ${w.landscape.towns.length} trains ${w.sim.trainIds().length} | places ${places.join(",") || "-"} | grand ${[...w.economy.grandPlans.values()].map((g) => `${g.id}@${g.stage}`).join(",") || "-"} | roadsJoined ${roads} | liveries ${liveries} | cars ${[...cars].map(([k, v]) => `${k} ${v}`).join(", ")} | industries ${[...roles].map(([k, v]) => `${k} ${v}`).join(", ")}`,
      );
    }
    console.log(`AUDIT_MAPS ${n} Game maps; used on: ${[...tally].map(([k, v]) => `${k} ${v}`).join(", ")}`);
    expect(n).toBeGreaterThanOrEqual(0);
  }, 600_000);
});
