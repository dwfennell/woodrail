import { describe, expect, it } from "vitest";
import { ASK_AFTER_GOAL, askAfterGoals, BATCH_MS, deviceOf, hostOf, MAX_EVENTS, Stats, type StatBatch, type StatsDeps } from "./stats";

function setup(over: Partial<StatsDeps> = {}) {
  const store = new Map<string, string>();
  const sent: { url: string; batch: StatBatch; leaving: boolean }[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  let clock = 1000;
  const deps: StatsDeps = {
    url: "https://cloud.test",
    build: "b1",
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    send: (url, body, leaving) => sent.push({ url, batch: JSON.parse(body) as StatBatch, leaving }),
    now: () => clock++,
    later: (fn, ms) => timers.push({ fn, ms }),
    host: "itch",
    device: "phone",
    languages: () => ({ lang: "de", browser: "fr" }),
    randomId: () => "0123456789abcdef",
    ...over,
  };
  return { stats: new Stats(deps), store, sent, timers, deps };
}

describe("Stats", () => {
  it("a batch says the language played in and the browser's, as they are when it goes, in counts and shared stats", () => {
    let lang = "en";
    const { stats, sent } = setup({ languages: () => ({ lang, browser: "de" }) });
    stats.record({ e: "start", mode: "game", fresh: true });
    // (The language is fetched after the stats are made: read when a batch goes, not before.)
    lang = "de";
    stats.flush(false);
    expect(sent[0].batch).toMatchObject({ anon: true, lang: "de", browser: "de" });
    stats.setConsent(true);
    stats.record({ e: "goal", id: "join-two", n: 1 });
    stats.flush(true);
    expect(sent[1].batch).toMatchObject({ id: "0123456789abcdef", lang: "de", browser: "de" });
  });

  it("before an answer: plain counts, with no id and nothing kept on the device", () => {
    const { stats, sent, timers, store } = setup();
    expect(stats.shouldAsk).toBe(true);
    expect(stats.counting).toBe(true);
    stats.record({ e: "start", mode: "game", fresh: true });
    stats.record({ e: "goal", id: "join-two", n: 1 });
    stats.record({ e: "error", msg: "boom" });
    expect(timers.length).toBe(1);
    timers[0].fn();
    expect(sent.length).toBe(1);
    expect(sent[0].batch.id).toBeUndefined();
    expect(sent[0].batch.anon).toBe(true);
    expect(sent[0].batch).toMatchObject({ build: "b1", host: "itch", device: "phone" });
    // (Errors aren't counts: held, for a yes.)
    expect(sent[0].batch.events.map((e) => e.e)).toEqual(["start", "goal"]);
    expect([...store.keys()]).toEqual([]);
    // A yes: what's held goes under the id, and nothing more as counts.
    stats.setConsent(true);
    expect(stats.counting).toBe(false);
    stats.record({ e: "end", mode: "game", minutes: 4 });
    stats.flush(true);
    expect(sent[1].batch.id).toBe("0123456789abcdef");
    expect(sent[1].batch.anon).toBeUndefined();
    expect(sent[1].batch.events.map((e) => e.e)).toEqual(["error", "end"]);
  });

  it("counts turned off: nothing sent, and what's waiting dropped; a yes still shares", () => {
    const { stats, sent, timers, store, deps } = setup();
    stats.record({ e: "start", mode: "game", fresh: true });
    stats.setCounts(false);
    expect(store.get("woodrail.stats.counts")).toBe("off");
    stats.record({ e: "goal", id: "join-two", n: 1 });
    for (const t of timers) t.fn();
    stats.flush(true);
    expect(sent).toEqual([]);
    expect(new Stats(deps).counting).toBe(false);
    // (Unanswered, counts off: held for a yes, as before counts.)
    stats.setConsent(true);
    stats.flush(true);
    expect(sent[0].batch.events.map((e) => e.e)).toEqual(["goal"]);
  });

  it("a no today keeps the counts; a no from before counts existed is counts off", () => {
    const { stats, sent, store, deps } = setup();
    stats.setConsent(false);
    expect(store.get("woodrail.stats.counts")).toBe("on");
    stats.record({ e: "start", mode: "game", fresh: true });
    stats.record({ e: "error", msg: "boom" });
    stats.flush(true);
    expect(sent.length).toBe(1);
    expect(sent[0].batch.anon).toBe(true);
    expect(sent[0].batch.events.map((e) => e.e)).toEqual(["start"]);
    expect(new Stats(deps).counting).toBe(true);
    // Before: the old question's no, and no counts key.
    const old = setup();
    old.store.set("woodrail.stats", "no");
    const s2 = new Stats(old.deps);
    expect(s2.counting).toBe(false);
    expect(s2.countsOn).toBe(false);
    expect(old.store.get("woodrail.stats.counts")).toBe("off");
    s2.record({ e: "start", mode: "game", fresh: true });
    s2.flush(true);
    expect(old.sent).toEqual([]);
    // …and can turn them on.
    s2.setCounts(true);
    s2.record({ e: "start", mode: "game", fresh: true });
    s2.flush(true);
    expect(old.sent.length).toBe(1);
  });

  it("asks nothing, and sends nothing, in a build without a stats URL", () => {
    const { stats, sent } = setup({ url: "" });
    expect(stats.available).toBe(false);
    expect(stats.shouldAsk).toBe(false);
    stats.setConsent(true);
    stats.record({ e: "goal", id: "g1", n: 1 });
    stats.flush(true);
    expect(sent).toEqual([]);
  });

  it("after a yes, batches events and sends them a minute after the first", () => {
    const { stats, sent, timers, store } = setup();
    stats.setConsent(true);
    expect(stats.shouldAsk).toBe(false);
    stats.record({ e: "start", mode: "game", fresh: true });
    stats.record({ e: "goal", id: "first-loop", n: 1 });
    expect(timers.length).toBe(1);
    expect(timers[0].ms).toBe(BATCH_MS);
    timers[0].fn();
    expect(sent.length).toBe(1);
    expect(sent[0].url).toBe("https://cloud.test/v1/stats");
    expect(sent[0].batch).toMatchObject({ id: "0123456789abcdef", build: "b1", host: "itch", device: "phone" });
    expect(sent[0].batch.events.map((e) => e.e)).toEqual(["start", "goal"]);
    expect(store.get("woodrail.stats.id")).toBe("0123456789abcdef");
    // Nothing waiting: nothing sent.
    stats.flush(true);
    expect(sent.length).toBe(1);
  });

  it("remembers the answer, and a no drops the id (what's waiting goes as plain counts)", () => {
    const { stats, sent, store, deps } = setup();
    stats.setConsent(true);
    stats.record({ e: "start", mode: "sandbox", fresh: false });
    stats.flush(false);
    stats.record({ e: "end", mode: "sandbox", minutes: 3 });
    stats.setConsent(false);
    stats.flush(true);
    expect(sent.length).toBe(2);
    expect(sent[1].batch.id).toBeUndefined();
    expect(sent[1].batch.anon).toBe(true);
    expect(store.get("woodrail.stats")).toBe("no");
    expect(store.has("woodrail.stats.id")).toBe(false);
    const again = new Stats(deps);
    expect(again.consent).toBe("no");
    expect(again.shouldAsk).toBe(false);
  });

  it("caps errors a session and events a batch", () => {
    const { stats, sent } = setup();
    stats.setConsent(true);
    for (let i = 0; i < 10; i++) stats.record({ e: "error", msg: `boom ${i}` });
    for (let i = 0; i < MAX_EVENTS * 2; i++) stats.record({ e: "goal", id: `g${i}`, n: i });
    stats.flush(true);
    const events = sent[0].batch.events;
    expect(events.filter((e) => e.e === "error").length).toBe(3);
    expect(events.length).toBe(MAX_EVENTS);
  });

  it("works without storage", () => {
    const { stats, sent } = setup({ storage: null });
    stats.setConsent(true);
    stats.record({ e: "start", mode: "game", fresh: true });
    stats.flush(true);
    expect(sent.length).toBe(1);
  });
});

describe("hostOf and deviceOf", () => {
  it("names where it's played", () => {
    expect(hostOf("html-classic.itch.zone")).toBe("itch");
    expect(hostOf("dwfennell.github.io")).toBe("pages");
    expect(hostOf("localhost")).toBe("local");
    expect(hostOf("claude.ai")).toBe("other");
  });
  it("names the device", () => {
    expect(deviceOf(false, 900)).toBe("desktop");
    expect(deviceOf(true, 390)).toBe("phone");
    expect(deviceOf(true, 820)).toBe("tablet");
  });
});

describe("Stats: railway snapshots' consent", () => {
  it("the one question's yes covers snapshots, and a no turns both off", () => {
    const { stats, store } = setup();
    expect(stats.shareMaps).toBe(false);
    stats.setConsent(true);
    expect(stats.shareMaps).toBe(true);
    expect(stats.shouldAsk).toBe(false);
    expect(stats.deviceId()).toBe("0123456789abcdef");
    stats.setConsent(false);
    expect(stats.shareMaps).toBe(false);
    expect(stats.deviceId()).toBeNull();
    expect(store.get("woodrail.stats.maps")).toBe("no");
  });

  it("a yes from before snapshots is asked once more, and can keep to stats", () => {
    const { stats, store, deps } = setup();
    store.set("woodrail.stats", "yes");
    const again = new Stats(deps);
    expect(again.shouldAsk).toBe(true);
    expect(again.asksAboutMaps).toBe(true);
    again.setMaps(false);
    expect(again.shouldAsk).toBe(false);
    expect(again.shareMaps).toBe(false);
    expect(again.consent).toBe("yes");
    expect(stats.shareMaps).toBe(false);
  });
});

describe("when the question is asked", () => {
  it("waits for the first goods delivered, not the first goal", () => {
    expect(askAfterGoals((id) => ["join-two", "place-train", "get-moving", "load-logs"].includes(id))).toBe(false);
    expect(askAfterGoals((id) => id === ASK_AFTER_GOAL)).toBe(true);
  });
  it("asks after a goal the game really has", async () => {
    const { GOALS } = await import("../game/goals");
    const goal = GOALS.find((g) => g.id === ASK_AFTER_GOAL);
    expect(goal).toBeDefined();
    expect(goal?.onMap).toBeUndefined(); // (on every map: every player can reach it)
    expect(goal?.needs).toBeUndefined();
  });
});
