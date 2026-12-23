import { describe, expect, it } from "vitest";
import { GOODS_ICON } from "../economy/cargo";
import { plus, type Bag } from "../economy/goods";
import { needBadge } from "../game/town-life";
import { townLevel, townStatus } from "../game/towns";
import { drawSign, sameBadge, signBadgeParts } from "./town-sign";

/** What a town received to stand at level `level` with `extra` on top (toward its next). */
function receivedAt(level: number, extra: Bag): Bag {
  let bag: Bag = {};
  for (let n = 0; n < level; n++) bag = plus(bag, townLevel(n).wants);
  return plus(bag, extra);
}

describe("a town sign's good", () => {
  it("is the town's next unmet need, with that good's icon and count (a City ★ with its first goods in, like Foxley)", () => {
    const status = townStatus(receivedAt(4, { planks: 33, flour: 18, stone: 15 }));
    expect(status).toMatchObject({ name: "City ★", wants: { planks: 33, flour: 18, stone: 15, iron: 10, furniture: 6 } });
    const badge = needBadge(status)!;
    expect(badge).toEqual({ wants: "iron", got: 0, of: 10 });
    // The picture and the number are the same good's: iron's, not the planks that are already full.
    expect(signBadgeParts(badge)).toEqual({ kind: "iron", icon: GOODS_ICON.iron, text: "0/10" });
  });

  it("moves on to the next good once one is complete, and leads with the first while it's short", () => {
    expect(needBadge(townStatus(receivedAt(4, { planks: 33, flour: 18, stone: 15, iron: 10 })))).toEqual({ wants: "furniture", got: 0, of: 6 });
    expect(needBadge(townStatus(receivedAt(4, { planks: 5, iron: 3 })))).toEqual({ wants: "planks", got: 5, of: 33 });
  });

  it("pictures every good with its own icon", () => {
    for (const kind of Object.keys(GOODS_ICON) as (keyof typeof GOODS_ICON)[]) expect(signBadgeParts({ wants: kind, got: 1, of: 2 }).icon).toBe(GOODS_ICON[kind]);
    expect(signBadgeParts({ count: 7 })).toEqual({ kind: "planks", icon: GOODS_ICON.planks, text: "7" });
  });

  it("is painted again only when what it shows changes", () => {
    expect(sameBadge({ wants: "iron", got: 0, of: 10 }, { wants: "iron", got: 0, of: 10 })).toBe(true);
    expect(sameBadge({ wants: "iron", got: 0, of: 10 }, { wants: "iron", got: 1, of: 10 })).toBe(false);
    expect(sameBadge({ wants: "iron", got: 0, of: 10 }, { wants: "planks", got: 0, of: 10 })).toBe(false);
    expect(sameBadge({ count: 3 }, { count: 3 })).toBe(true);
    expect(sameBadge({ count: 3 }, null)).toBe(false);
    expect(sameBadge(null, null)).toBe(true);
  });
});

/** A canvas whose 2D context only records what's painted (vitest runs without a DOM): text measured at 0.6 em a letter. */
function fakeCanvas() {
  const arcs: { x: number; y: number; r: number; fill: string }[] = [];
  const texts: { text: string; x: number; y: number; px: number; align: string }[] = [];
  let fill = "";
  const ctx = {
    font: "",
    textAlign: "left",
    textBaseline: "",
    strokeStyle: "",
    lineWidth: 1,
    get fillStyle() {
      return fill;
    },
    set fillStyle(v: string) {
      fill = v;
    },
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    fill() {},
    stroke() {},
    arc(x: number, y: number, r: number) {
      arcs.push({ x, y, r, fill });
    },
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText(t: string) {
      return { width: t.length * 0.6 * Number(/(\d+)px/.exec(ctx.font)![1]) };
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, px: Number(/(\d+)px/.exec(ctx.font)![1]), align: ctx.textAlign });
    },
  };
  return { canvas: { getContext: () => ctx } as unknown as HTMLCanvasElement, arcs, texts };
}

describe("a town sign's line pegs (spec 2026-12-10-station-line-pegs.md)", () => {
  const five = ["#e0533d", "#2f6db5", "#e6b52c", "#3c9a5f", "#8a4fb5"];

  it("paints a peg per line in its colour under the name, all inside the rim, the name moved up for them", () => {
    const { canvas, arcs, texts } = fakeCanvas();
    drawSign(canvas, "Larkfield", null, { colours: five, more: 0 });
    expect(arcs.map((a) => a.fill)).toEqual(five);
    const name = texts.find((t) => t.text === "Larkfield")!;
    for (const a of arcs) {
      expect(a.x - a.r).toBeGreaterThan(14);
      expect(a.x + a.r).toBeLessThan(512 - 14);
      expect(a.y + a.r).toBeLessThan(128 - 14);
      // (Clear of the name's letters: their middle and half their size above the pegs' tops.)
      expect(name.y + name.px / 2).toBeLessThanOrEqual(a.y - a.r + 2);
    }
  });

  it("says +N after the pegs past the room, and keeps a Game mode badge's room clear", () => {
    const { canvas, arcs, texts } = fakeCanvas();
    drawSign(canvas, "Rookhurst", { wants: "iron", got: 2, of: 10 }, { colours: five.slice(0, 4), more: 3 });
    expect(arcs).toHaveLength(4);
    const more = texts.find((t) => t.text === "+3")!;
    expect(more).toBeDefined();
    // Every peg and the +3 left of the rule before the badge (x 330).
    for (const a of arcs) expect(a.x + a.r).toBeLessThan(330);
    expect(more.x + more.text.length * 0.6 * more.px).toBeLessThan(330);
    expect(texts.some((t) => t.text === "2/10")).toBe(true);
  });

  it("without pegs, paints the sign as before (the name in its usual place and size)", () => {
    const a = fakeCanvas();
    drawSign(a.canvas, "Ashby", null);
    const b = fakeCanvas();
    drawSign(b.canvas, "Ashby", null, { colours: [], more: 0 });
    expect(b.texts).toEqual(a.texts);
    expect(a.arcs).toHaveLength(0);
    expect(a.texts[0]).toMatchObject({ y: 68, px: 64 });
  });
});
