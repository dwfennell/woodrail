/**
 * `planWay`'s choices are kept per layout (`cacheOf`): a lift bridge going up or coming down changes them, whatever
 * else has or hasn't moved meanwhile. (Choices made while a bridge was up stood after it came down, till a switch was
 * next thrown: a train's next stop past the bridge had "no way on" from points it reached then.)
 */
import { expect, test } from "vitest";
import { appendPiece, connectorRef, Layout } from "../track";
import { Sim } from "../sim";
import { waysFrom } from "./graph";
import { planWay } from "./plan";

test("planWay sees a lift bridge go up and come down, with or without a switch thrown meanwhile", () => {
  const layout = new Layout();
  const s0 = layout.addPiece("straight-144", { x: 0, z: 0, heading: 0 });
  const sw = appendPiece(layout, "switch", false, connectorRef(s0, 1));
  // (The straight road: the bridge, then the stop. The branch: a dead end.)
  const bridge = appendPiece(layout, "kit-lift-bridge", false, connectorRef(sw, 1));
  const target = appendPiece(layout, "straight-144", false, connectorRef(bridge, 1));
  appendPiece(layout, "straight-144", false, connectorRef(sw, 2));
  const other = layout.addPiece("switch", { x: 0, z: 2000, heading: 0 });
  const sim = new Sim(layout);
  const ways = waysFrom(layout, sw, 0);
  const way = () => planWay(layout, sw, 0, ways, target);
  expect(way()).toBe(0);
  expect(sim.raiseBridge(bridge)).toBe(true);
  // (Up: it joins nothing, and no way on leads to the stop.)
  expect(way()).toBe(-1);
  layout.setSwitchState(other, 1);
  expect(way()).toBe(-1);
  for (let i = 0; i < 120 * 12 && (sim.bridgeRaised(bridge) || layout.deckTurning(bridge)); i++) sim.tick();
  expect([sim.bridgeRaised(bridge), layout.deckTurning(bridge)]).toEqual([false, false]);
  expect(way()).toBe(0);
});
