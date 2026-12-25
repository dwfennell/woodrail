import { describe, expect, it } from "vitest";
import { BLUEPRINTS, BRANCHES, describeNeed, describePrice, needTag, CITY_FIRST, TIER3_COINS } from "./blueprints";
import { Progress } from "./progress";
import { ready, seenOf, TECHS, techOf, unlocksOf } from "./tech";
import { queueOf } from "./research";
import { ruleOf, THING_RULES } from "./things";
import { PLACES } from "./places";
import { BUILD_TECH, YARD_COSTS } from "./yards";
import { RECIPES } from "../economy/economy";
import type { YardBuild } from "../economy/boats";

/** The rows once planned and never built, trimmed from the tree (2026-11-09): ideas on the design pages now. */
const TRIMMED = ["trade", "monorail", "racecourse", "zoo", "ski", "rocket", "launch"];

describe("the blueprint catalogue", () => {
  it("has unique ids, real branches and real prerequisites, and no loops", () => {
    const ids = new Set(BLUEPRINTS.map((b) => b.id));
    expect(ids.size).toBe(BLUEPRINTS.length);
    const branches = new Set(BRANCHES.map((b) => b.id));
    for (const b of BLUEPRINTS) {
      expect(branches.has(b.branch), b.id).toBe(true);
      for (const n of b.needs) expect(ids.has(n), `${b.id} needs ${n}`).toBe(true);
    }
    const seen = new Set<string>();
    const visit = (id: string, path: string[]) => {
      expect(path.includes(id), `loop: ${[...path, id].join(" → ")}`).toBe(false);
      if (seen.has(id)) return;
      for (const n of techOf(id)!.needs) visit(n, [...path, id]);
      seen.add(id);
    };
    for (const b of BLUEPRINTS) visit(b.id, []);
  });

  it("every row needs only rows, brings something, and every thing's blueprint is a row (only what's in the game)", () => {
    for (const b of BLUEPRINTS) {
      for (const n of b.needs) expect(techOf(n), `${b.id} needs ${n}`).toBeDefined();
      expect(unlocksOf(b.id).length + (b.feature ? 1 : 0), b.id).toBeGreaterThan(0);
    }
    for (const rule of Object.values(THING_RULES)) if (rule!.tech) expect(techOf(rule!.tech), rule!.label).toBeDefined();
    // (The rows once planned and never built are gone from the tree: tree trim, 2026-11-09.)
    for (const id of TRIMMED) expect(techOf(id), id).toBeUndefined();
  });

  it("quarries wait for mills and a school beside a city (no school or library blueprint any more)", () => {
    const p = Progress.fresh();
    p.learned.add("farming");
    p.learned.add("mills");
    expect(ready(p, "quarries")).toBe(false);
    p.landmarks.add("city-school");
    expect(ready(p, "quarries")).toBe(true);
  });

  it("a new player sees the key blueprints, a ? next to them, and nothing further; learning shows more", () => {
    const p = Progress.fresh();
    let seen = seenOf(p);
    expect(seen.get("switches")).toBe("shown");
    expect(seen.get("routes")).toBe("shown"); // key (Signals and routes)
    expect(seen.get("signal-boxes")).toBe("hint"); // after signals and routes
    expect(seen.get("telegraph")).toBe("unseen"); // after signal boxes
    expect(seen.get("radio")).toBe("unseen");
    p.learned.add("switches");
    p.learned.add("passengers");
    seen = seenOf(p);
    expect(seen.get("junctions")).toBe("shown");
    expect(seen.get("dining")).toBe("shown");
  });

  it("a card that needs no other is a key one, so the board shows it (Study hall and the Scenery kit since the tech tree audit of 2026-12-04); Town hall alone stays hidden", () => {
    const loose = BLUEPRINTS.filter((b) => b.needs.length === 0 && !b.key).map((b) => b.id);
    expect(loose).toEqual(["town-hall"]);
    const seen = seenOf(Progress.fresh());
    for (const id of ["study-hall", "scenery"]) expect(seen.get(id), id).toBe("shown");
  });

  it("Town hall and Park stay hidden till something next to them is learned", () => {
    const seen = seenOf(Progress.fresh());
    expect(seen.get("town-hall")).toBe("unseen");
    expect(seen.get("park")).not.toBe("shown");
  });

  it("every branch has a row (none left empty by the trim)", () => {
    for (const b of BRANCHES) expect(BLUEPRINTS.some((x) => x.branch === b.id), b.id).toBe(true);
  });

  it("an old save naming the trimmed rows loads: they're dropped from learned, the queue, set-aside and early goods; the rest kept", () => {
    const data = {
      owned: [],
      learned: ["switches", "trade", "harbours", "rocket"],
      coins: 120,
      research: {
        current: "rocket",
        next: "trade",
        later: ["zoo", "tank", "monorail", "racecourse"],
        got: [["planks", 3]],
        study: 4,
        held: [["ski", { got: [["planks", 2]], study: 1 }], ["bridges", { got: [["planks", 1]], study: 0 }]],
        early: [["launch", [["planks", 5]]], ["junctions", [["planks", 2]]]],
      },
    };
    const p = Progress.fromJSON(JSON.parse(JSON.stringify(data)));
    expect([...p.learned].sort()).toEqual(["harbours", "switches"]);
    expect(p.coins).toBe(120);
    const r = p.research;
    expect(queueOf(r).filter((id) => TRIMMED.includes(id))).toEqual([]);
    expect(r.current === null || !TRIMMED.includes(r.current)).toBe(true);
    expect(queueOf(r)).toContain("tank");
    expect([...r.held.keys()]).toEqual(["bridges"]);
    expect([...r.early.keys()]).toEqual(["junctions"]);
    // And it saves and loads again as it is, naming none of them.
    const again = JSON.stringify(Progress.fromJSON(JSON.parse(JSON.stringify(p.toJSON()))).toJSON());
    for (const id of TRIMMED) expect(again.includes(`"${id}"`), id).toBe(false);
    expect(again).toBe(JSON.stringify(p.toJSON()));
  });

  it("an old save's risers and loops come back as bridges and junctions", () => {
    // (An old save's board, and its school and library blueprints, are dropped.)
    const p = Progress.fromJSON({ owned: [], learned: ["switches", "heights", "loops", "school", "library"], board: ["loops"] });
    expect([...p.learned].sort()).toEqual(["bridges", "junctions", "switches"]);
    expect("board" in p.toJSON()).toBe(false);
  });

  it("an old save's Signals or Train routes comes back as Signals and routes, learned and in the research queue", () => {
    expect(techOf("signals")).toBeUndefined();
    expect(techOf("routes")!.label).toBe("Signals and routes");
    expect(ruleOf("piece:signal")!.tech).toBe("routes");
    // Either learned: the merged row learned (its Signal known, the routes' engine card too).
    for (const learned of [["switches", "signals"], ["switches", "routes"], ["switches", "signals", "routes"]]) {
      const p = Progress.fromJSON({ owned: [], learned });
      expect([...p.learned].sort(), learned.join()).toEqual(["routes", "switches"]);
      expect(p.knows("piece:signal"), learned.join()).toBe(true);
      expect(JSON.stringify(p.toJSON().learned)).not.toContain("signals");
    }
    // Signals in research (its goods given kept), Train routes queued after it: the one row, once.
    const q = Progress.fromJSON({ owned: [], learned: ["switches"], research: { current: "signals", next: "routes", later: ["bridges", "signals"], got: [["planks", 3]], study: 0 } });
    expect([q.research.current, ...queueOf(q.research)]).toEqual(["routes", "bridges"]);
    expect(q.research.got).toEqual({ planks: 3 });
    // Signals queued behind something else: the merged row in its place.
    const r = Progress.fromJSON({ owned: [], learned: ["switches"], research: { current: "bridges", next: "signals", got: [], study: 0 } });
    expect([r.research.current, ...queueOf(r.research)]).toEqual(["bridges", "routes"]);
    // Signals learned, Train routes still in research: learned, and out of the queue.
    const s = Progress.fromJSON({ owned: [], learned: ["switches", "signals"], research: { current: "routes", next: "bridges", got: [["planks", 2]], study: 0 } });
    expect(s.learned.has("routes")).toBe(true);
    expect([s.research.current, ...queueOf(s.research)].filter(Boolean)).toEqual(["bridges"]);
    // Nothing needs the old id any more.
    for (const t of TECHS) expect(t.needs, t.id).not.toContain("signals");
  });

  it("describes prices and requirements in words", () => {
    expect(describePrice({ planks: 16, coins: 40 })).toBe("16 planks + 40 coins");
    expect(describePrice({ coins: 60, goods: { iron: 10 } })).toBe("10 iron + 60 coins");
    expect(describeNeed({ kind: "count", stat: "loadsMoved", n: 200 })).toBe("200 loads moved");
    // (At a size, as a place's card names it: "a town" read as any place, "2 towns" as two places of any size.)
    expect(describeNeed({ kind: "level", level: 4, towns: 3 })).toBe("3 places at City ★ size");
    expect(describeNeed({ kind: "level", level: 2 })).toBe("a place at Town size");
    expect(needTag({ kind: "level", level: 3 })).toBe("🏙️ City size");
    expect(needTag({ kind: "level", level: 2, towns: 2 })).toBe("🏙️ 2 at Town size");
    // A locked card's tag in the web, short (QA 2026-11-05 #5).
    expect(needTag({ kind: "level", level: 3 })).toBe("🏙️ City size");
    expect(needTag({ kind: "delivered", good: "furniture", n: 30 })).toBe("📦 30 furniture");
    expect(needTag({ kind: "count", stat: "loadsMoved", n: 200 })).toBe("200 loads moved");
  });
});

describe("research coins by tier (spec 2026-11-28-late-game-coin-sinks.md, D)", () => {
  it("tier 3 asks twice its row's coins (10 060 in all as written, 19 880 asked), but a City's first two; tier 1 none", () => {
    expect(TIER3_COINS).toBe(2);
    for (const b of BLUEPRINTS) if ((b.tier ?? 1) === 1) expect(b.research.coins ?? 0, b.id).toBe(0);
    const total = BLUEPRINTS.filter((b) => b.tier === 3).reduce((n, b) => n + (b.research.coins ?? 0), 0);
    const first = BLUEPRINTS.filter((b) => CITY_FIRST.has(b.id)).reduce((n, b) => n + (b.research.coins ?? 0), 0);
    expect([...CITY_FIRST].map((id) => BLUEPRINTS.find((b) => b.id === id)!.research.coins)).toEqual([80, 160]);
    // (10 080 before the tech tree audit of 2026-12-04: Car carrier went to tier 2, −160; Smithy 60 → 200, +140.)
    expect(total).toBe((10_060 - first) * TIER3_COINS + first);
    // (A row's own price, as written, doubled: Grab cranes.)
    const cranes = BLUEPRINTS.find((b) => b.id === "cranes3")!;
    expect(cranes.research.coins).toBe(cranes.price.coins! * TIER3_COINS);
  });
});

/**
 * Tech tree audit 2026-12-04, #1: a card that asks for a good, at its school or for what it builds, can only be met if
 * something makes that good. River barges' tug once took iron, so the card was learned four hours before a foundry
 * could stand; Electricity, the Lift bridge, Shipyards, the Goods engine and the Diesel asked for goods no card among
 * their needs made. Here every good asked for must be made by an industry this card or one of its needs brings.
 */
describe("no good before its maker (tech tree audit 2026-12-04)", () => {
  // Who makes what: each industry's blueprint, from its piece (`piece:depot-<role>`) and the role's recipe.
  const makers = new Map<string, Set<string>>();
  for (const [thing, rule] of Object.entries(THING_RULES)) {
    if (!rule) continue;
    const role = thing.startsWith("piece:depot-") ? thing.slice("piece:depot-".length) : null;
    const recipe = role ? (RECIPES as Record<string, { takes: readonly string[]; gives: readonly string[] } | undefined>)[role] : undefined;
    if (!recipe || !rule.tech) continue;
    // (A store gives what it takes: a warehouse, a harbour. It makes nothing.)
    for (const g of recipe.gives) if (!recipe.takes.includes(g)) (makers.get(g) ?? makers.set(g, new Set()).get(g)!).add(rule.tech);
  }
  // On every starter map from the first minute: the forest and sawmill.
  const STARTER = new Set(["log", "planks"]);
  const chain = (id: string, out = new Set<string>([id])): Set<string> => {
    for (const n of techOf(id)!.needs) if (!out.has(n)) chain(n, out.add(n));
    return out;
  };
  // Stone is cut by Quarries, a key card open at the first City: a card that needs a City (or comes after one that
  // does) may ask for it. Every tier-3 card needs a school beside a city.
  const cityAfter = (id: string): boolean => [...chain(id)].some((x) => techOf(x)!.requires.some((n) => (n.kind === "level" && n.level >= 3) || n.kind === "landmark"));
  const unmet = (id: string, goods: Readonly<Record<string, number>>): string[] => {
    const have = chain(id);
    return Object.keys(goods).filter((g) => (goods[g] ?? 0) > 0 && !STARTER.has(g) && !(g === "stone" && cityAfter(id)) && ![...(makers.get(g) ?? [])].some((m) => have.has(m)));
  };

  it("knows who makes the goods cards ask for", () => {
    expect([...(makers.get("iron") ?? [])]).toEqual(["foundry"]);
    expect([...(makers.get("flour") ?? [])]).toEqual(["mills"]);
    expect([...(makers.get("tools") ?? [])]).toEqual(["smithy"]);
  });

  it("a card's research asks only for goods made by it or a card it needs", () => {
    const bad = BLUEPRINTS.flatMap((b) => unmet(b.id, b.research.goods).map((g) => `${b.id}: ${g}`));
    expect(bad).toEqual([]);
  });

  it("what a card brings is built only from goods made by it or a card it needs: things, town places and yards' boats", () => {
    const bad: string[] = [];
    for (const [thing, rule] of Object.entries(THING_RULES)) if (rule?.tech && techOf(rule.tech)) for (const g of unmet(rule.tech, rule.cost as Record<string, number>)) bad.push(`${thing} (${rule.tech}): ${g}`);
    for (const place of PLACES) if (place.tech) for (const g of unmet(place.tech, place.goods as Record<string, number>)) bad.push(`place ${place.id} (${place.tech}): ${g}`);
    const yardTech: Record<YardBuild, string> = { tug: "barges", barge: "barges", ship: BUILD_TECH.ship!.tech, ferry: BUILD_TECH.ferry!.tech };
    for (const build of Object.keys(YARD_COSTS) as YardBuild[]) for (const g of unmet(yardTech[build], YARD_COSTS[build] as Record<string, number>)) bad.push(`${build} (${yardTech[build]}): ${g}`);
    expect(bad).toEqual([]);
  });
});
