import { describe, expect, it } from "vitest";
import { BRIDGE_LENGTH, RAMP_LENGTH, RISER_HEIGHT } from "./constants";
import { kitOf } from "./kits";
import { Layout } from "./layout";
import { endPierLengths, OPEN_END, OPEN_START, openEnds } from "./open-ends";

const at = (x: number, z: number, heading = 0) => ({ x, z, heading });
const D = Math.SQRT1_2;

/** Two bridges `levels` up, end to end along x, their joint at x = 216 (z = 0). Their ids. */
function twoBridges(l: Layout, levels: number, z = 0): [number, number] {
  const y = levels * RISER_HEIGHT;
  return [l.addPiece("bridge", at(0, z), y), l.addPiece("bridge", at(BRIDGE_LENGTH, z), y)];
}
const ends = (l: Layout, id: number, levels: number) => openEnds(l, l.getPiece(id)!, levels, id);

describe("openEnds", () => {
  it("has an end pier about 19 mm long at each end of a bridge", () => {
    const [a, b] = endPierLengths("bridge", false);
    expect(a).toBeCloseTo(19.4, 0);
    expect(b).toBeCloseTo(19.4, 0);
  });

  it("leaves out both bridges' piers where their joint stands over a line on the ground, square on", () => {
    const l = new Layout();
    const [a, b] = twoBridges(l, 2);
    l.addPiece("straight-216", at(BRIDGE_LENGTH, -108, Math.PI / 2));
    expect(ends(l, a, 2)).toBe(OPEN_END);
    expect(ends(l, b, 2)).toBe(OPEN_START);
  });

  it("does so at 45° too, and for a line on a stone viaduct a level up under a bridge two levels up", () => {
    const l = new Layout();
    const [a, b] = twoBridges(l, 3);
    l.addPiece("viaduct", at(BRIDGE_LENGTH - 216 * D, -216 * D, Math.PI / 4), RISER_HEIGHT);
    expect(ends(l, a, 3)).toBe(OPEN_END);
    expect(ends(l, b, 3)).toBe(OPEN_START);
  });

  it("keeps the piers where the line passes under an arch, clear of the ends", () => {
    const l = new Layout();
    const [a, b] = twoBridges(l, 2);
    // Under the first bridge's first arch (its middle at 0.28 of its length).
    l.addPiece("straight-216", at(60, -108, Math.PI / 2));
    expect(ends(l, a, 2)).toBe(0);
    expect(ends(l, b, 2)).toBe(0);
  });

  it("keeps a pier a line passes beside, not under", () => {
    const l = new Layout();
    const [a] = twoBridges(l, 2);
    // Parallel to the bridges, a track's width and more off to the side.
    l.addPiece("straight-216", at(108, 46), 0);
    expect(ends(l, a, 2)).toBe(0);
  });

  it("doesn't count the track it's joined to at its own height, nor track above it, nor in a tunnel under the felt", () => {
    const l = new Layout();
    const [a, b] = twoBridges(l, 2);
    l.addPiece("straight-216", at(BRIDGE_LENGTH, -108, Math.PI / 2), 3 * RISER_HEIGHT);
    l.addPiece("straight-216", at(0, -108, Math.PI / 2), -2 * RISER_HEIGHT);
    expect(ends(l, a, 2)).toBe(0);
    expect(ends(l, b, 2)).toBe(0);
  });

  it("leaves out a pier over a station's platform", () => {
    const l = new Layout();
    const [a] = twoBridges(l, 2);
    // A platform straight along z, beside the joint: its platform (on its +l side, toward −x here) under it.
    const off = kitOf("kit-platform-furnished")!.footprint[0].l;
    l.addPiece("kit-platform-furnished", at(BRIDGE_LENGTH - 8 + off, -108, Math.PI / 2));
    expect(ends(l, a, 2)).toBe(OPEN_END);
  });

  it("leaves out a pier over a road, when the land says one's there", () => {
    const l = new Layout();
    const [a, b] = twoBridges(l, 2);
    const road = (x: number, _z: number, below: number) => Math.abs(x - BRIDGE_LENGTH) < 30 && below > 0;
    expect(openEnds(l, l.getPiece(a)!, 2, a, road)).toBe(OPEN_END);
    expect(openEnds(l, l.getPiece(b)!, 2, b, road)).toBe(OPEN_START);
  });

  it("works along a curved bridge's ends", () => {
    const l = new Layout();
    const c = l.addPiece("bridge-curve", at(0, 0), 2 * RISER_HEIGHT);
    // A line on the ground across its start, square to it.
    l.addPiece("straight-216", at(4, -108, Math.PI / 2));
    expect(ends(l, c, 2) & OPEN_START).toBe(OPEN_START);
    expect(ends(l, c, 2) & OPEN_END).toBe(0);
  });

  it("has no pier to leave out at a ramp's toe on the ground", () => {
    const l = new Layout();
    const r = l.addPiece("ramp", at(0, 0), 0);
    l.addPiece("straight-216", at(4, -108, Math.PI / 2), -RISER_HEIGHT);
    expect(ends(l, r, 0)).toBe(0);
  });

  it("leaves out the pier at a ramp's high end over a lower line", () => {
    const l = new Layout();
    const r = l.addPiece("ramp", at(0, 0), RISER_HEIGHT);
    const len = RAMP_LENGTH;
    l.addPiece("straight-216", at(len - 4, -108, Math.PI / 2), 0);
    expect(ends(l, r, 1)).toBe(OPEN_END);
  });

  it("only for pieces on their own supports", () => {
    const l = new Layout();
    const s = l.addPiece("straight-216", at(0, 0), 2 * RISER_HEIGHT);
    l.addPiece("straight-216", at(BRIDGE_LENGTH, -108, Math.PI / 2));
    expect(ends(l, s, 2)).toBe(0);
  });
});
