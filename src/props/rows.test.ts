import { describe, expect, it } from "vitest";
import { edgeCottage, ROW_ASSETS, ROW_BODIES, ROW_ROOFS, rowAssetIds, rowColours, repainted, rowFor, rowHash, rowVariant, shopKind, townPalette, TOWN_EDGE } from "./rows";
import { stacks } from "./storeys";

describe("towns in rows: colours and assets", () => {
  it("a variant names one body and one roof, the same in every town", () => {
    const seen = new Set<string>();
    for (let v = 0; v < ROW_BODIES.length * ROW_ROOFS.length; v++) {
      const c = rowColours(v);
      expect(c.door).not.toBe(c.body);
      seen.add(`${c.body} ${c.roof}`);
    }
    expect(seen.size).toBe(40);
    // An old save's hue shifts (0 to 3): four different bodies under the first roof.
    expect(new Set([0, 1, 2, 3].map((v) => rowColours(v).body)).size).toBe(4);
    expect(new Set([0, 1, 2, 3].map((v) => rowColours(v).roof)).size).toBe(1);
  });

  const bodyOf = (v: number) => v % ROW_BODIES.length;
  const roofOf = (v: number) => Math.floor(v / ROW_BODIES.length);

  it("a town has one set of colours, steady, and its neighbours in number another", () => {
    for (let town = 1; town <= 12; town++) {
      const p = townPalette(7, town);
      expect(townPalette(7, town)).toEqual(p);
      expect(new Set(p.bodies).size).toBe(4);
      expect(townPalette(7, town + 1)).not.toEqual(p);
      // (Never the far shore's blue roof.)
      expect(Math.max(...p.roofs)).toBeLessThan(ROW_ROOFS.length - 1);
    }
  });

  it("most of a town is under one roof colour, in three wall colours: an odd one out now and then", () => {
    for (let town = 1; town <= 6; town++) {
      const p = townPalette(7, town);
      const all = Array.from({ length: 600 }, (_, cell) => rowVariant(p, rowHash(cell, town), []));
      const main = all.filter((v) => roofOf(v) === p.roofs[0]).length / all.length;
      expect(main).toBeGreaterThan(0.75);
      expect(main).toBeLessThan(0.92);
      const odd = all.filter((v) => bodyOf(v) === p.bodies[3]).length / all.length;
      expect(odd).toBeGreaterThan(0.04);
      expect(odd).toBeLessThan(0.18);
    }
  });

  it("a saved house is painted in its town's colours, once, keeping its body if the town builds in it", () => {
    for (let town = 1; town <= 12; town++) {
      const p = townPalette(7, town);
      for (let cell = 0; cell < 20; cell++)
        for (let v = 0; v < ROW_BODIES.length * (ROW_ROOFS.length - 1); v++) {
          const hash = rowHash(cell, town);
          const now = repainted(v, p, hash, []);
          expect(p.bodies).toContain(bodyOf(now));
          expect(p.roofs).toContain(roofOf(now));
          if (p.bodies.includes(bodyOf(v))) expect(bodyOf(now)).toBe(bodyOf(v));
          expect(repainted(now, p, hash, [])).toBe(now);
        }
    }
  });

  it("a building made since the palettes came never changes", () => {
    for (let town = 1; town <= 12; town++)
      for (let cell = 0; cell < 200; cell++) {
        const p = townPalette(7, town);
        const v = rowVariant(p, rowHash(cell, town), [rowVariant(p, cell, [])]);
        expect(repainted(v, p, rowHash(cell, town), [])).toBe(v);
      }
  });

  it("a slice never takes the body colour of one beside it, and a pair is two colours", () => {
    const p = townPalette(7, 1);
    for (let h = 0; h < 200; h++) {
      const beside = [rowVariant(p, h * 31 + 5, []), rowVariant(p, h * 17 + 3, []), rowVariant(p, h * 13 + 1, [])];
      const v = rowVariant(p, h, beside);
      expect(beside.map(bodyOf)).not.toContain(bodyOf(v));
      expect(p.bodies).toContain(bodyOf(v));
      expect(rowVariant(p, h, beside)).toBe(v);
      expect(rowColours(v).second).not.toBe(rowColours(v).body);
    }
  });

  it("a row keeps clear what its building does, not its whole tile: track fits beside it as it did beside a house", async () => {
    const { rowFootprint, civicAssets } = await import("./rows");
    for (const id of [...rowAssetIds(), ...civicAssets().map((c) => c.id)]) {
      const f = rowFootprint(id);
      const lot = id === "row-court" || civicAssets().some((c) => c.id === id && c.squares === 2) || ["row-terrace", "row-bakery", "row-cafe", "row-post", "row-flats"].includes(id) ? 72 : 36;
      // (8 mm in from each end of its lot, and no deeper than a house: 48 mm.)
      expect(f.hd, id).toBeLessThanOrEqual(lot - 8);
      expect(f.hw, id).toBeLessThanOrEqual(24);
    }
  });

  it("every house and shop a town builds today has a row", () => {
    for (const old of ["bldg-townhouse", "bldg-thatched-cottage", "bldg-timber-house", "bldg-bungalow", "bldg-brick-house", "bldg-narrow-house", "bldg-semi-detached", "bldg-villa", "bldg-terrace", "bldg-cottage-row", "bldg-corner-shop", "bldg-toy-shop", "bldg-apartment-block", "bldg-bakery", "bldg-cafe", "bldg-post-office"]) {
      expect(rowAssetIds()).toContain(rowFor(old));
    }
  });

  it("every landmark, place and civic style a town can put up has a model made for its lot", async () => {
    const { LANDMARKS } = await import("../game/landmarks");
    const { PLACES } = await import("../game/places");
    const { STYLES_BY_LEVEL } = await import("./storeys");
    const { fitScale, PLACE_MIN_FIT } = await import("./towns");
    const { civicRow, civicAssets, rowSquares } = await import("./rows");
    const made = new Set([...rowAssetIds(), ...civicAssets().map((c) => c.id)]);
    const want: [string, number, number][] = [["bldg-church", 2, 1], ["bldg-church", 4, 1]];
    for (const m of LANDMARKS) for (const [n, list] of [[1, m.models.one], [2, m.models.two], [4, [...(m.models.four ?? []), ...m.models.two]]] as const) for (const a of list) want.push([a, n, 1]);
    for (const m of PLACES) for (const [n, list] of [[1, m.models.one], [2, m.models.two], [4, [...(m.models.four ?? []), ...m.models.two]]] as const) for (const a of list) want.push([a, n, PLACE_MIN_FIT]);
    for (const st of STYLES_BY_LEVEL) for (const [n, list] of [[1, st.one], [2, st.two], [4, st.four]] as const) for (const a of list) want.push([a, n, 1]);
    let civic = 0;
    for (const [asset, squares, min] of want) {
      // (Park furniture, `scene-*`, stays as it is; a model that doesn't fit a lot never goes up on it.)
      if (!asset.startsWith("bldg-") || fitScale(asset, squares, min) === null) continue;
      const row = civicRow(asset, squares) ?? rowFor(asset);
      expect(row, `${asset} on ${squares}`).toBeDefined();
      expect(made, `${asset} on ${squares}`).toContain(row);
      if (civicRow(asset, squares)) civic++;
      // Made for that lot (on a block, one for two squares may stand on the street's two).
      const lot = rowSquares(row!);
      if (civicRow(asset, squares)) expect(lot === squares || (squares === 4 && lot === 2), `${row} on ${squares}`).toBe(true);
    }
    expect(civic).toBeGreaterThan(20);
    expect(civicAssets()).toHaveLength(23);
  });

  it("every row can gain storeys", () => {
    expect(rowAssetIds()).toHaveLength(20);
    for (const id of rowAssetIds()) expect(stacks(id), id).toBe(true);
    expect(ROW_ASSETS.four.court).toBe("row-court");
  });

  it("about half the new houses at a town's edge are cottages, of both kinds; none nearer in; the same every time", () => {
    const at = (away: number) => Array.from({ length: 400 }, (_, k) => edgeCottage(away, rowHash(k * 7, 3)));
    expect(at(TOWN_EDGE - 1).every((a) => a === undefined)).toBe(true);
    const edge = at(TOWN_EDGE);
    expect(edge).toEqual(at(TOWN_EDGE));
    const share = edge.filter((a) => a !== undefined).length / edge.length;
    expect(share).toBeGreaterThan(0.45);
    expect(share).toBeLessThan(0.65);
    expect(new Set(edge.filter((a) => a !== undefined))).toEqual(new Set(ROW_ASSETS.one.low));
  });

  it("a plain shop is one of four kinds, evenly, and never a new kind that stands beside it", () => {
    const ids = Array.from({ length: 800 }, (_, k) => k);
    for (const kind of [ROW_ASSETS.one.shop[0], ...ROW_ASSETS.one.shops]) {
      const share = ids.filter((id) => shopKind(id, []) === kind).length / ids.length;
      expect(share, kind).toBeGreaterThan(0.19);
      expect(share, kind).toBeLessThan(0.31);
    }
    const [a, b, c] = ROW_ASSETS.one.shops;
    for (const id of ids) {
      expect([a, b]).not.toContain(shopKind(id, [a, b]));
      // (Whether it stays plain goes by its id alone: see `shopKind`.)
      expect(shopKind(id, [a, b, c]) === "row-shop").toBe(shopKind(id, []) === "row-shop");
    }
  });
});
