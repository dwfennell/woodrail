/**
 * The booking table lets go of a train's track when the train is gone, with another lying derailed too. (It pruned
 * only when it had more stamps than the sim had trains; a derailed train has no stamp but is one of the sim's, so a
 * train taken off then held the track it stood on, and a line's trains stood short of it waiting on nobody.)
 */
import { expect, test } from "vitest";
import { appendPiece, connectorRef, Layout } from "../track";
import { Sim } from "../sim";
import { bookingsOf } from "./bookings";

test("a train taken off while another lies derailed holds no track", () => {
  const layout = new Layout();
  const ids = [layout.addPiece("straight-144", { x: 0, z: 0, heading: 0 })];
  for (let i = 0; i < 30; i++) ids.push(appendPiece(layout, "straight-144", false, connectorRef(ids[ids.length - 1], 1)));
  const sim = new Sim(layout);
  const put = (i: number) => {
    const r = sim.addTrain(["engine", "timber"], { pieceId: ids[i], pathIndex: 0, reversed: false, s: 100 });
    if (r.kind !== "placed") throw new Error("no room");
    return r.trainId;
  };
  const a = put(5);
  const b = put(15);
  const c = put(25);
  const books = bookingsOf(layout, sim);
  sim.tick();
  expect(books.now(true).holdsOn(ids[25]).map((h) => h.key)).toEqual([c]);
  // (The track moved under B: it lies derailed. Then C is picked up.)
  sim.trackChanged([ids[15]]);
  sim.tick();
  books.now(true);
  expect(sim.getTrain(b)!.derailed).toBe(true);
  sim.removeTrain(c);
  sim.tick();
  expect(books.now(true).holdsOn(ids[25])).toEqual([]);
  expect(books.blockerOf(a, [{ pieceId: ids[25], path: 0 }])).toBe(-1);
});
