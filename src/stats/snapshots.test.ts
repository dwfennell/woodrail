import { describe, expect, it } from "vitest";
import { BUILD_EVERY_MS, DAY_MS, MAX_PER_DAY, SETTLE_MS, Snapshots, type SnapshotDeps } from "./snapshots";

function setup(over: { shareMaps?: boolean; map?: string | null; accept?: () => boolean } = {}) {
  const store = new Map<string, string>();
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const timers: { fn: () => void; ms: number; done?: boolean }[] = [];
  let clock = 1_000_000;
  const deps: SnapshotDeps = {
    stats: { shareMaps: over.shareMaps ?? true, deviceId: () => "0123456789abcdef", about: { build: "b1", host: "itch", device: "phone" }, url: "https://cloud.test" },
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    mapText: async () => (over.map === undefined ? "woodrail-map:1:abc" : over.map),
    send: async (url, body) => {
      sent.push({ url, body: JSON.parse(body) as Record<string, unknown> });
      return over.accept?.() ?? true;
    },
    now: () => clock,
    later: (fn, ms) => timers.push({ fn, ms }),
  };
  /** Runs the timers not yet run, then lets the sends settle. */
  const fire = async () => {
    for (const t of timers.filter((t) => !t.done)) {
      t.done = true;
      t.fn();
    }
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };
  return { snaps: new Snapshots(deps), sent, timers, store, fire, tick: (ms: number) => (clock += ms) };
}
const both = (id: string) => id === "join-two" || id === "place-train";
const first = (id: string) => id === "join-two";
const at = (n: number) => () => n;

describe("Snapshots", () => {
  it("sends nothing till two towns are joined and an engine is on the track", async () => {
    const { snaps, sent, timers, fire } = setup();
    snaps.goal("join-two", first, at(1));
    expect(timers).toEqual([]);
    snaps.goal("place-train", both, at(2));
    expect(timers.length).toBe(1);
    expect(timers[0].ms).toBe(SETTLE_MS);
    await fire();
    expect(sent.length).toBe(1);
    expect(sent[0].url).toBe("https://cloud.test/v1/snapshots");
    expect(sent[0].body).toEqual({ id: "0123456789abcdef", map: "woodrail-map:1:abc", goals: 2, why: "goal:place-train", build: "b1", host: "itch", device: "phone" });
  });

  it("goals ticked within a minute make one snapshot, of the latest", async () => {
    const { snaps, sent, timers, fire } = setup();
    snaps.goal("place-train", both, at(2));
    snaps.goal("get-moving", both, at(3));
    snaps.goal("first-delivery", both, at(4));
    expect(timers.length).toBe(1);
    await fire();
    expect(sent.map((s) => [s.body.why, s.body.goals])).toEqual([["goal:first-delivery", 4]]);
  });

  it("a goal ticked while building waits joins its snapshot", async () => {
    const { snaps, sent, timers, fire } = setup();
    snaps.edited(both, at(2));
    snaps.goal("get-moving", both, at(3));
    expect(timers.length).toBe(1);
    await fire();
    expect(sent.map((s) => [s.body.why, s.body.goals])).toEqual([["goal:get-moving", 3]]);
  });

  it("sends nothing for a player who doesn't share their railway, or when there's no map", async () => {
    for (const s of [setup({ shareMaps: false }), setup({ map: null })]) {
      s.snaps.goal("place-train", both, at(2));
      s.snaps.edited(both, at(2));
      await s.fire();
      expect(s.sent).toEqual([]);
    }
  });

  it("building: one a minute after the first edit, then none for a while", async () => {
    const { snaps, sent, timers, tick, fire } = setup();
    snaps.edited(first, at(1));
    expect(timers).toEqual([]);
    snaps.edited(both, at(2));
    snaps.edited(both, at(2));
    expect(timers.length).toBe(1);
    expect(timers[0].ms).toBe(SETTLE_MS);
    await fire();
    expect(sent.map((s) => s.body.why)).toEqual(["building"]);
    tick(BUILD_EVERY_MS - 1);
    snaps.edited(both, at(2));
    expect(timers.length).toBe(1);
    tick(1);
    snaps.edited(both, at(2));
    expect(timers.length).toBe(2);
  });

  it(`${MAX_PER_DAY} in any day, then more the next: a keen player keeps sending`, async () => {
    const { snaps, sent, timers, tick, fire } = setup();
    for (let i = 0; i < MAX_PER_DAY + 3; i++) {
      snaps.goal(`g${i}`, both, at(i));
      await fire();
      tick(2 * 60_000);
    }
    expect(sent.length).toBe(MAX_PER_DAY);
    const n = timers.length;
    snaps.edited(both, at(9));
    expect(timers.length).toBe(n);
    tick(DAY_MS);
    snaps.goal("later", both, at(20));
    await fire();
    expect(sent.length).toBe(MAX_PER_DAY + 1);
  });

  it("counts only what the Worker took: one turned away (429) doesn't use up the day", async () => {
    let ok = false;
    const { snaps, sent, tick, fire, store } = setup({ accept: () => ok });
    for (let i = 0; i < MAX_PER_DAY + 2; i++) {
      snaps.goal(`g${i}`, both, at(i));
      await fire();
      tick(2 * 60_000);
    }
    expect(sent.length).toBe(MAX_PER_DAY + 2);
    expect(store.get("woodrail.stats.maps.times") ?? "[]").toBe("[]");
    ok = true;
    for (let i = 0; i < MAX_PER_DAY + 2; i++) {
      snaps.goal(`h${i}`, both, at(i));
      await fire();
      tick(2 * 60_000);
    }
    expect(sent.length).toBe(MAX_PER_DAY + 2 + MAX_PER_DAY);
  });

  it("a device that used up the old lifetime cap of 20 sends again", async () => {
    const { snaps, sent, store, fire } = setup();
    store.set("woodrail.stats.maps.sent", "20");
    snaps.goal("g", both, at(9));
    await fire();
    expect(sent.length).toBe(1);
  });
});
