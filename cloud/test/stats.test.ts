import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { handleStats, MAX_STATS_BYTES, points } from "../src/stats";

const URL_ = "https://cloud.test/v1/stats";
const batch = (events: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({ id: "0123456789abcdef", build: "b1", host: "itch", device: "phone", events, ...over });

function fake() {
  const written: AnalyticsEngineDataPoint[] = [];
  return { env: { STATS: { writeDataPoint: (p?: AnalyticsEngineDataPoint) => void written.push(p!) } }, written };
}
const post = (body: string, e = fake().env, origin = "https://html-classic.itch.zone") =>
  handleStats(new Request(URL_, { method: "POST", body, headers: { Origin: origin, "Content-Type": "text/plain" } }), e, { "Access-Control-Allow-Origin": "*" });

describe("stats", () => {
  it("writes one data point an event, from any page", async () => {
    const f = fake();
    const res = await post(
      batch([
        { e: "start", mode: "game", fresh: true, t: 1 },
        { e: "goal", id: "first-loop", n: 1, t: 2 },
        { e: "end", mode: "game", minutes: 12.5, t: 3 },
        { e: "error", msg: "x".repeat(500), t: 4 },
        { e: "nonsense", t: 5 },
      ]),
      f.env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(f.written.map((p) => p.blobs![0])).toEqual(["start", "goal", "end", "error"]);
    expect(f.written[0]).toEqual({ indexes: ["0123456789abcdef"], blobs: ["start", "game", "", "b1", "itch", "phone", "", ""], doubles: [0, 1] });
    expect(f.written[1].blobs![2]).toBe("first-loop");
    expect(f.written[2].doubles![0]).toBe(12.5);
    expect((f.written[3].blobs![2] as string).length).toBe(200);
  });

  it("takes steps (a goal-like moment the player doesn't see) and an end's goals done", async () => {
    const f = fake();
    await post(batch([{ e: "step", id: "learn:switches", t: 1 }, { e: "end", mode: "game", minutes: 3, goals: 7, t: 2 }, { e: "step", id: 5, t: 3 }], { id: undefined, anon: true }), f.env);
    expect(f.written[0]).toEqual({ indexes: ["anon"], blobs: ["step", "game", "learn:switches", "b1", "itch", "phone", "", ""], doubles: [0, 0] });
    // (An older build's end: no active minutes, marked as not sent.)
    expect(f.written[1].doubles).toEqual([3, 7, 0, 0]);
    // (A step with no id is skipped.)
    expect(f.written.length).toBe(2);
  });

  it("an end's active minutes: kept with a mark that they were sent, never more than its minutes", async () => {
    const f = fake();
    await post(batch([{ e: "end", mode: "game", minutes: 60, active: 4.5, goals: 3, t: 1 }, { e: "end", mode: "sandbox", minutes: 2, active: 0, t: 2 }, { e: "end", mode: "game", minutes: 1, active: 9, t: 3 }, { e: "end", mode: "game", minutes: 5, active: "lots", t: 4 }]), f.env);
    expect(f.written.map((p) => p.doubles)).toEqual([
      [60, 3, 4.5, 1],
      [2, 0, 0, 1],
      [1, 0, 1, 1],
      [5, 0, 0, 0],
    ]);
  });

  it("keeps the language played in and the browser's: only ones the game has, anything else as other, none from an older build", async () => {
    const languages = async (over: Record<string, unknown>) => {
      const f = fake();
      await post(batch([{ e: "start", mode: "game", fresh: true, t: 1 }], over), f.env);
      return f.written[0].blobs!.slice(6);
    };
    expect(await languages({ lang: "de", browser: "de" })).toEqual(["de", "de"]);
    expect(await languages({ lang: "en", browser: "other" })).toEqual(["en", "other"]);
    expect(await languages({ lang: "xx", browser: "gsw-CH" })).toEqual(["other", "other"]);
    expect(await languages({ lang: "en", browser: 5 })).toEqual(["en", "other"]);
    expect(await languages({})).toEqual(["", ""]);
  });

  it("takes plain counts with no id, under one shared index, and no errors", async () => {
    const f = fake();
    const body = JSON.stringify({ anon: true, build: "b1", host: "itch", device: "phone", events: [{ e: "start", mode: "game", fresh: true, t: 1 }, { e: "goal", id: "join-two", n: 1, t: 2 }, { e: "error", msg: "boom", t: 3 }] });
    expect((await post(body, f.env)).status).toBe(204);
    expect(f.written.map((p) => p.blobs![0])).toEqual(["start", "goal"]);
    expect(f.written.every((p) => p.indexes![0] === "anon")).toBe(true);
    // An id with anon, or neither: turned away.
    expect((await post(batch([], { anon: true })))).toHaveProperty("status", 400);
    expect((await post(JSON.stringify({ build: "b1", events: [] })))).toHaveProperty("status", 400);
  });

  it("turns away a malformed or oversized batch", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post(batch([], { id: "nope" }))).status).toBe(400);
    expect((await post(batch(Array(51).fill({ e: "goal", id: "g", n: 1 })))).status).toBe(400);
    expect((await post(batch([{ e: "error", msg: "x".repeat(MAX_STATS_BYTES) }]))).status).toBe(413);
    expect(points({ id: "0123456789abcdef", events: "x" })).toBeNull();
  });

  it("stops reading a body past the limit, when it doesn't say how long it is", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (++pulled > 1000) c.close();
        else c.enqueue(new Uint8Array(1024).fill(120));
      },
    });
    const req = new Request(URL_, { method: "POST", body });
    expect(req.headers.get("Content-Length")).toBeNull();
    expect((await handleStats(req, fake().env, {})).status).toBe(413);
    expect(pulled).toBeLessThan(100);
  });

  it("is served by the Worker from any origin, and answers a preflight", async () => {
    const res = await worker.fetch(new Request(URL_, { method: "POST", body: batch([{ e: "start", mode: "sandbox", fresh: false }]), headers: { "Content-Type": "text/plain", Origin: "https://html-classic.itch.zone" } }), env);
    expect(res.status).toBe(204);
    const pre = await worker.fetch(new Request(URL_, { method: "OPTIONS", headers: { Origin: "https://example.com" } }), env);
    expect(pre.status).toBe(204);
    expect(pre.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    const get = await worker.fetch(new Request(URL_, { method: "GET" }), env);
    expect(get.status).toBe(405);
  });

  it("leaves the saves' origin check as it was", async () => {
    const res = await worker.fetch(new Request("https://cloud.test/v1/saves/game", { headers: { Origin: "https://v6p9d9t4.ssl.hwcdn.net", "X-Woodrail-Code": "acorn-badge-otter-0420" } }), env);
    expect(res.status).toBe(403);
  });
});
