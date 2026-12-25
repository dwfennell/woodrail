import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CARGO_KINDS } from "../economy/cargo";
import { DROP_LAYER_MS, engineSound, Gate, GUARD_WHISTLE_GAP_MS, IDLE_SUSPEND_MS, LOAD_GAP_MS, loadSound, NEWS, NEWS_GAP_MS, SOFT_SWITCH_GAP_MS, SOLD_GAP_MS, ToyAudio } from "./audio";
import { LOOP_MARGIN_S, LOOP_S, PLACES } from "./clips";

/** A gain, frequency or rate: remembers where it was last sent. */
class Param {
  constructor(public value = 1) {}
  setTargetAtTime(v: number) {
    this.value = v;
  }
  setValueAtTime(v: number) {
    this.value = v;
  }
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
}
interface Node {
  gain: Param;
  playbackRate: Param;
  buffer: { name: string } | null;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  started: boolean;
  /** Stopped at once; `stopping`, only set to stop later (which never comes while the context sleeps). */
  stopped: boolean;
  stopping: boolean;
  into: Node | null;
}
class FakeContext {
  state = "running";
  currentTime = 0;
  destination = {};
  sources: Node[] = [];
  tones = 0;
  private node(): Node {
    const n = {
      gain: new Param(), playbackRate: new Param(), frequency: new Param(), Q: new Param(), pan: new Param(0), type: "", buffer: null, loop: false, loopStart: 0, loopEnd: 0,
      started: false, stopped: false, stopping: false, into: null as Node | null,
      connect: (to: Node) => (n.into = to),
      start: () => (n.started = true),
      stop: (at?: number) => (at === undefined ? (n.stopped = true) : (n.stopping = true)),
      disconnect: () => (n.into = null),
    };
    return n as unknown as Node;
  }
  createGain = () => this.node();
  createStereoPanner = () => this.node();
  createDynamicsCompressor = () => this.node();
  air = this.node();
  createBiquadFilter = () => this.air;
  createOscillator = () => (this.tones++, this.node());
  createBufferSource = () => {
    const n = this.node();
    this.sources.push(n);
    return n;
  };
  decodeAudioData = async (data: { name: string }) => ({ duration: 0.5, name: data.name });
  suspend = async () => void (this.state = "suspended");
  resume = async () => void (this.state = "running");
}

let audio: ToyAudio;
let ctx: FakeContext;
let listeners: Record<string, () => void>;
let doc: { hidden: boolean };
let fetched: string[];
let there: boolean;

const nameOf = (url: string) => url.split("/").pop()!.replace(".m4a", "");
/** The one-shots played so far, by file, and the loops sounding with their levels. */
const shots = () => ctx.sources.filter((s) => !s.loop).map((s) => s.buffer!.name);
const loops = () => Object.fromEntries(ctx.sources.filter((s) => s.loop && !s.stopped && !s.stopping).map((s) => [s.buffer!.name, s.into!.gain.value]));
const settle = () => vi.advanceTimersByTimeAsync(1);

/** A page tapped once, its clips loaded. */
async function tapped(): Promise<void> {
  audio = new ToyAudio();
  listeners.pointerdown();
  ctx = (audio as unknown as { ctx: FakeContext }).ctx;
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  listeners = {};
  doc = { hidden: false };
  fetched = [];
  there = true;
  const on = (type: string, f: () => void) => (listeners[type] = f);
  vi.stubGlobal("window", { addEventListener: on, AudioContext: FakeContext });
  vi.stubGlobal("document", { get hidden() { return doc.hidden; }, addEventListener: on });
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(nameOf(url));
    return { ok: there, arrayBuffer: async () => ({ name: nameOf(url) }) };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("loading", () => {
  it("nothing before a gesture, then the one-shots and trains once, and no background till it's in view", async () => {
    audio = new ToyAudio();
    expect(fetched).toEqual([]);
    await tapped();
    expect(fetched).toContain("place-2");
    expect(fetched).toContain("loop-steam");
    expect(fetched).not.toContain("loop-meadow");
    const n = fetched.length;
    listeners.pointerdown();
    expect(fetched).toHaveLength(n);
    audio.setPlace("meadow", 1);
    await settle();
    expect(fetched.slice(n)).toEqual(["loop-meadow"]);
  });

  it("nothing for a muted or hidden page, or one driven by automation; unmuted, it loads", async () => {
    audio = new ToyAudio();
    audio.setMuted(true);
    audio.setPlace("meadow", 1);
    listeners.pointerdown();
    await settle();
    expect(fetched).toEqual([]);
    audio.setMuted(false);
    await settle();
    expect(fetched).toContain("tap-1");
    expect(fetched).toContain("loop-meadow");
    fetched = [];
    vi.stubGlobal("navigator", { webdriver: true });
    await tapped();
    audio.setPlace("meadow", 1);
    await settle();
    expect(fetched).toEqual([]);
  });
});

describe("one-shots", () => {
  it("plays the clip; the same take isn't heard twice running", async () => {
    await tapped();
    for (let i = 0; i < 30; i++) audio.putdown(true);
    const heard = shots();
    expect(heard).toHaveLength(30);
    expect(new Set(heard)).toEqual(new Set(["place-1", "place-2"]));
    for (let i = 1; i < heard.length; i++) expect(heard[i]).not.toBe(heard[i - 1]);
  });

  it("a clip that can't load has a synthesised tone in its place; a loop is silent", async () => {
    there = false;
    await tapped();
    audio.tap();
    audio.news("grew");
    audio.setEngine("steam", 1, 1);
    audio.setPlace("meadow", 1);
    await settle();
    expect(ctx.tones).toBe(2);
    expect(ctx.sources).toHaveLength(0);
  });

  it("nothing's heard muted, hidden, or from too far off", async () => {
    await tapped();
    audio.couple(0, 0);
    audio.setMuted(true);
    audio.tap();
    audio.setMuted(false);
    doc.hidden = true;
    audio.tap();
    expect(shots()).toEqual([]);
    doc.hidden = false;
    audio.tap();
    expect(shots()).toEqual(["tap-1"]);
  });

  it("a load by its goods: every kind has one", () => {
    expect(loadSound("planks")).toBe("load-wood");
    expect(loadSound("coal")).toBe("load-stone");
    expect(loadSound("flour")).toBe("load-sack");
    expect(loadSound("iron")).toBe("load-metal");
    for (const c of CARGO_KINDS) expect(loadSound(c), c).toMatch(/^load-/);
  });

  it("an engine's sound by its look", () => {
    expect(engineSound("diesel")).toBe("diesel");
    expect(engineSound("metro")).toBe("electric");
    expect(engineSound("steam" as Parameters<typeof engineSound>[0])).toBe("steam");
  });
});

describe("what comes in bursts is held back", () => {
  it("a gate lets one through, then none till its gap has passed", () => {
    const g = new Gate(500);
    expect([g.open(1000), g.open(1001), g.open(1499), g.open(1500)]).toEqual([true, false, false, true]);
  });

  it("deliveries: one note however many come together; none from out of view, which doesn't use up the turn", async () => {
    await tapped();
    expect(audio.sold(0, 0)).toBe(false);
    expect(audio.sold(0.5, 0)).toBe(true);
    for (let i = 0; i < 10; i++) expect(audio.sold(0.5, 0)).toBe(false);
    vi.advanceTimersByTime(SOLD_GAP_MS);
    expect(audio.sold(0.5, 0)).toBe(true);
    expect(shots().every((s) => s.startsWith("sold"))).toBe(true);
  });

  it("cranes: a busy depot's loads set down together are one sound; one out of view doesn't use up the turn", async () => {
    await tapped();
    audio.load("coal", 0, 0);
    for (let i = 0; i < 8; i++) audio.load("planks", 0.5, 0);
    expect(shots()).toEqual(["load-wood-1"]);
    vi.advanceTimersByTime(LOAD_GAP_MS);
    audio.load("coal", 0.5, 0);
    expect(shots()).toEqual(["load-wood-1", "load-stone-1"]);
  });

  it("good news: together, only a bigger one is heard, over the smaller", async () => {
    await tapped();
    expect(audio.news("goal")).toBe(true);
    expect(audio.news("done")).toBe(false);
    expect(audio.news("goal")).toBe(false);
    expect(audio.news("grew")).toBe(true);
    expect(ctx.sources[0].into!.gain.value).toBe(0); // (the goal fades under it)
    expect(audio.news("learned")).toBe(false);
    vi.advanceTimersByTime(NEWS_GAP_MS);
    expect(audio.news("done")).toBe(true);
    expect(shots()).toEqual(["goal-1", "grew-1", "done-1"]);
    expect(NEWS.at(-1)).toBe("land");
  });

  it("routed trains' switches and guards' whistles: one so often", async () => {
    await tapped();
    expect([audio.softSwitchClunk(0), audio.softSwitchClunk(0)]).toEqual([true, false]);
    vi.advanceTimersByTime(SOFT_SWITCH_GAP_MS);
    expect(audio.softSwitchClunk(0)).toBe(true);
    expect([audio.guardWhistle(0.02, 0), audio.guardWhistle(0.5, 0), audio.guardWhistle(0.5, 0)]).toEqual([false, true, false]);
    vi.advanceTimersByTime(GUARD_WHISTLE_GAP_MS);
    expect(audio.guardWhistle(0.5, 0)).toBe(true);
  });

  it("whistles: only a clearly nearer one cuts in, and the first fades", async () => {
    await tapped();
    vi.advanceTimersByTime(1000);
    expect(audio.whistle(0.3, 0)).toBe(true);
    expect(audio.whistle(0.35, 0)).toBe(false);
    expect(audio.whistle(0.5, 0)).toBe(true);
    expect(ctx.sources[0].into!.gain.value).toBe(0);
  });
});

describe("the background and the trains", () => {
  it("what's in view before the first tap starts with it (a page plays nothing till it's touched)", async () => {
    audio = new ToyAudio();
    audio.setPlace("meadow", 1);
    audio.setPlace("water", 0.6);
    listeners.pointerdown();
    ctx = (audio as unknown as { ctx: FakeContext }).ctx;
    await settle();
    expect(Object.keys(loops()).sort()).toEqual(["loop-meadow", "loop-water"]);
  });

  it("each layer at its level, going round between its margins; at 0 it stops", async () => {
    await tapped();
    audio.setPlace("meadow", 1);
    audio.setPlace("water", 0.5);
    await settle();
    const now = loops();
    expect(Object.keys(now).sort()).toEqual(["loop-meadow", "loop-water"]);
    expect(now["loop-meadow"]).toBeGreaterThan(now["loop-water"]);
    const src = ctx.sources.find((s) => s.buffer!.name === "loop-meadow")!;
    expect([src.loopStart, src.loopEnd]).toEqual([LOOP_MARGIN_S, LOOP_MARGIN_S + LOOP_S.meadow]);
    audio.setPlace("water", 0);
    expect(Object.keys(loops())).toEqual(["loop-meadow"]);
  });

  it("a train's rolling follows how much of it is seen and how fast it goes", async () => {
    await tapped();
    audio.setEngine("diesel", 0.4, 0.2);
    const src = ctx.sources[0];
    const [quiet, slow] = [src.into!.gain.value, src.playbackRate.value];
    audio.setEngine("diesel", 0.9, 1);
    expect(ctx.sources).toHaveLength(1);
    expect(src.into!.gain.value).toBeGreaterThan(quiet);
    expect(src.playbackRate.value).toBeGreaterThan(slow);
  });

  it("zoomed out, the background is duller; the trains aren't put through it", async () => {
    await tapped();
    const hz = () => (ctx.air as unknown as { frequency: Param }).frequency.value;
    const near = hz();
    audio.setDistance(1);
    expect(hz()).toBeLessThan(near / 3);
    audio.setPlace("meadow", 1);
    audio.setEngine("steam", 1, 1);
    await settle();
    const through = (name: string) => ctx.sources.find((s) => s.buffer!.name === name)!.into!.into;
    expect(through("loop-meadow")).toBe(ctx.air);
    expect(through("loop-steam")).not.toBe(ctx.air);
  });

  it("mute stops them all; sound on brings them back as they were", async () => {
    await tapped();
    audio.setPlace("meadow", 1);
    audio.setPlace("woods", 1);
    await settle();
    audio.setPlace("woods", 0); // (still fading when it's muted)
    audio.setMuted(true);
    expect(loops()).toEqual({});
    // Ended there and then, their memory let go: the context sleeps, so a stop set for later wouldn't come.
    expect(ctx.sources).toHaveLength(2);
    for (const s of ctx.sources) expect([s.stopped, s.buffer, s.into]).toEqual([true, null, null]);
    expect(ctx.state).toBe("suspended");
    audio.setMuted(false);
    expect(Object.keys(loops())).toEqual(["loop-meadow"]);
    expect(ctx.state).toBe("running");
  });

  it("a layer left behind lets its memory go, and is fetched again on coming back", async () => {
    await tapped();
    const count = () => fetched.filter((f) => f === "loop-woods").length;
    audio.setPlace("woods", 1);
    await settle();
    audio.setPlace("woods", 0);
    vi.advanceTimersByTime(DROP_LAYER_MS / 2);
    audio.setPlace("woods", 1); // back soon: still there
    vi.advanceTimersByTime(DROP_LAYER_MS * 2);
    await settle();
    expect(count()).toBe(1);
    for (let visit = 2; visit <= 3; visit++) {
      audio.setPlace("woods", 0);
      vi.advanceTimersByTime(DROP_LAYER_MS + 1);
      audio.setPlace("woods", 1);
      await settle();
      expect(count()).toBe(visit);
      expect(Object.keys(loops())).toEqual(["loop-woods"]);
    }
  });
});

describe("the audio context sleeps when nothing's heard", () => {
  it("a while after the last sound, and wakes for the next", async () => {
    await tapped();
    audio.tap();
    vi.advanceTimersByTime(IDLE_SUSPEND_MS);
    expect(ctx.state).toBe("running");
    vi.advanceTimersByTime(IDLE_SUSPEND_MS);
    expect(ctx.state).toBe("suspended");
    audio.tap();
    expect(ctx.state).toBe("running");
  });

  it("the background holds it awake, and once that has faded it sleeps", async () => {
    await tapped();
    for (const p of PLACES) audio.setPlace(p, 1);
    await settle();
    vi.advanceTimersByTime(IDLE_SUSPEND_MS * 10);
    expect(ctx.state).toBe("running");
    for (const p of PLACES) audio.setPlace(p, 0);
    vi.advanceTimersByTime(IDLE_SUSPEND_MS);
    expect(ctx.state).toBe("running"); // (still fading)
    vi.advanceTimersByTime(IDLE_SUSPEND_MS * 5);
    expect(ctx.state).toBe("suspended");
    for (const p of PLACES) audio.setPlace(p, 0); // (as each frame may)
    expect(ctx.state).toBe("suspended");
  });

  it("a background that can't load doesn't keep it awake; one that arrives late wakes it", async () => {
    there = false;
    await tapped();
    audio.setPlace("meadow", 1);
    await settle();
    vi.advanceTimersByTime(IDLE_SUSPEND_MS * 3);
    expect(ctx.state).toBe("suspended");
    let arrive = () => {};
    vi.stubGlobal("fetch", (url: string) => new Promise((done) => (arrive = () => done({ ok: true, arrayBuffer: async () => ({ name: nameOf(url) }) }))));
    audio.setPlace("water", 1);
    await settle();
    expect(ctx.state).toBe("suspended");
    arrive();
    await settle();
    expect(ctx.state).toBe("running");
    expect(Object.keys(loops())).toEqual(["loop-water"]);
  });

  it("at once when the page is hidden; shown again, the background goes on", async () => {
    await tapped();
    audio.setPlace("meadow", 1);
    await settle();
    doc.hidden = true;
    listeners.visibilitychange();
    expect(ctx.state).toBe("suspended");
    audio.tap();
    expect(ctx.state).toBe("suspended");
    doc.hidden = false;
    listeners.visibilitychange();
    expect(ctx.state).toBe("running");
  });

  it("while the system has it stopped (iOS: Siri, an alarm), one-shots are let go, not saved up to sound at once", async () => {
    await tapped();
    const heard = () => shots().length + ctx.tones;
    const before = heard();
    const resume = ctx.resume;
    ctx.state = "interrupted";
    ctx.resume = async () => Promise.reject(new Error("not allowed"));
    for (let i = 0; i < 50; i++) {
      audio.whistle(1, 0);
      audio.crossing(1, 0);
      audio.tap();
      await vi.advanceTimersByTimeAsync(2500);
    }
    expect(heard()).toBe(before);
    // The system lets go: heard again, from the next one.
    ctx.resume = resume;
    audio.tap();
    await settle();
    expect(ctx.state).toBe("running");
    audio.tap();
    expect(heard()).toBe(before + 1);
  });

  it("a tap starts it again if the system stopped it (iOS: interrupted by a call)", async () => {
    await tapped();
    ctx.state = "interrupted";
    listeners.pointerdown();
    expect(ctx.state).toBe("running");
  });
});
