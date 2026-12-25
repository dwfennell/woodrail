import type { CargoKind } from "../economy/cargo";
import type { CarLook } from "../sim/cars";
import { ClipBank, ENGINE_SOUNDS, type EngineSound, LOOP_MARGIN_S, type Loop, LOOP_S, PLACES, type Place, type Shot, SHOT_NAMES } from "./clips";

/** The sound an engine of this look makes: diesels and electrics (metro trains too) their own, every other engine steam. */
export function engineSound(look: CarLook): EngineSound {
  if (look === "diesel") return "diesel";
  if (look === "electric" || look === "metro") return "electric";
  return "steam";
}

/** Routed trains' switch throws are heard at most once in this long (ms). */
export const SOFT_SWITCH_GAP_MS = 700;

/** After the last sound has died away (and with no loop sounding), the AudioContext is suspended this much later (ms), so its thread sleeps; the next sound wakes it. */
export const IDLE_SUSPEND_MS = 3000;

/** Least time between two station guards' whistles (ms). */
export const GUARD_WHISTLE_GAP_MS = 1500;

/** Goods delivered to towns are heard at most once in this long (ms): a busy map makes 4 to 20 deliveries a minute, often in bunches. */
export const SOLD_GAP_MS = 2000;

/** Cranes' loads are heard at most once in this long (ms): a busy depot sets several down together. */
export const LOAD_GAP_MS = 300;

/** Good news within this long of other good news is heard only if it's bigger (ms). */
export const NEWS_GAP_MS = 1500;

/** A layer of the background unheard for this long lets its memory go (ms). */
export const DROP_LAYER_MS = 60_000;

/** Lets something through at most once every `ms` (by the times given). */
export class Gate {
  private last = -Infinity;

  constructor(readonly ms: number) {}

  /** May it go at `now` (ms)? If so, the gate shuts for the next `ms`. */
  open(now: number): boolean {
    if (now - this.last < this.ms) return false;
    this.last = now;
    return true;
  }
}

/** Good news, smallest first: something made or bought, a goal ticked, something learned, a town grown, new land. */
export const NEWS = ["done", "goal", "learned", "grew", "land"] as const;
export type News = (typeof NEWS)[number];

/** What a crane setting goods down sounds like, by the goods. */
type Load = "load-wood" | "load-stone" | "load-sack" | "load-metal";
const LOAD: Record<CargoKind, Load> = {
  log: "load-wood",
  planks: "load-wood",
  furniture: "load-wood",
  toys: "load-wood",
  fruit: "load-wood",
  fish: "load-wood",
  cheese: "load-wood",
  juice: "load-wood",
  jam: "load-wood",
  stone: "load-stone",
  coal: "load-stone",
  ore: "load-stone",
  bricks: "load-stone",
  glass: "load-stone",
  grain: "load-sack",
  flour: "load-sack",
  sugar: "load-sack",
  cocoa: "load-sack",
  chocolate: "load-sack",
  bread: "load-sack",
  flowers: "load-sack",
  mail: "load-sack",
  post: "load-sack",
  iron: "load-metal",
  tools: "load-metal",
  milk: "load-metal",
  autos: "load-metal",
  oil: "load-metal",
  water: "load-metal",
  paint: "load-metal",
  icecream: "load-metal",
};
export const loadSound = (cargo: CargoKind): Load => LOAD[cargo];

/**
 * Each one-shot's level (its file peaks at -3 dB), and the simple tone that stands in when its clip can't load: pitch
 * (Hz) and how long it rings (s). What's heard often is quiet; what's rare may be a little louder.
 */
const MIX: Record<Shot, { readonly gain: number; readonly tone: readonly [number, number] }> = {
  // What the player touches: wood on wood.
  place: { gain: 0.2, tone: [392, 0.07] },
  pickup: { gain: 0.09, tone: [523, 0.04] },
  putdown: { gain: 0.13, tone: [294, 0.06] },
  lay: { gain: 0.14, tone: [440, 0.05] },
  rotate: { gain: 0.09, tone: [440, 0.04] },
  draw: { gain: 0.035, tone: [587, 0.02] },
  tap: { gain: 0.05, tone: [523, 0.02] },
  refuse: { gain: 0.13, tone: [165, 0.1] },
  switch: { gain: 0.16, tone: [220, 0.09] },
  // Trains and cranes, in view (`listen` gives at most HEAR_GAIN on top).
  couple: { gain: 0.24, tone: [523, 0.05] },
  bump: { gain: 0.13, tone: [330, 0.05] },
  crash: { gain: 0.4, tone: [196, 0.2] },
  lift: { gain: 0.2, tone: [165, 0.15] },
  "load-wood": { gain: 0.16, tone: [220, 0.09] },
  "load-stone": { gain: 0.14, tone: [196, 0.09] },
  "load-sack": { gain: 0.16, tone: [165, 0.09] },
  "load-metal": { gain: 0.12, tone: [262, 0.09] },
  whistle: { gain: 0.26, tone: [392, 0.4] },
  "guard-whistle": { gain: 0.14, tone: [784, 0.25] },
  // What the railway tells the player: soft low notes.
  depart: { gain: 0.15, tone: [262, 0.5] },
  crossing: { gain: 0.24, tone: [392, 0.5] },
  sold: { gain: 0.15, tone: [392, 0.3] },
  done: { gain: 0.14, tone: [440, 0.5] },
  goal: { gain: 0.17, tone: [330, 0.7] },
  learned: { gain: 0.18, tone: [330, 0.9] },
  grew: { gain: 0.2, tone: [262, 1.1] },
  land: { gain: 0.2, tone: [262, 1.2] },
};

/** Each loop's level when it's fully there (the files are made equally loud). */
const LAYER_GAIN: Record<Place, number> = { meadow: 0.4, woods: 0.36, water: 0.13, harbour: 0.3, town: 0.3, farm: 0.3, works: 0.2 };
const ENGINE_GAIN = 0.12;
/** How fast a layer comes and goes (s, a time constant): places drift in; engines follow what's seen more closely. */
const LAYER_GLIDE_S = 1.1;
const ENGINE_GLIDE_S = 0.3;
/** A change of a loop's level or pace smaller than this isn't worth a node's automation. */
const HARDLY = 0.02;

/** The background's brightest note (Hz) at a distance (0 to 1). */
const airHz = (far: number): number => 7000 * (1200 / 7000) ** far;

const isPlace = (name: Loop): name is Place => (PLACES as readonly string[]).includes(name);
const LOOPS: readonly Loop[] = [...PLACES, ...ENGINE_SOUNDS];

interface LoopNodes {
  readonly gain: GainNode;
  readonly src: AudioBufferSourceNode;
}

/** A loop's state: how loud it's asked to be (0 to 1) and how fast it turns, and its nodes while it sounds. */
interface LoopState {
  level: number;
  pace: number;
  playing: LoopNodes | null;
  /** Waiting to let its memory go. */
  drop: ReturnType<typeof setTimeout> | null;
}

/**
 * The game's sounds (docs/agents/sound.md): one-shots of wood and soft low notes, over a background of places and the
 * trains' rolling. Clips load after the first tap (a background layer when it's first in view); a one-shot that can't
 * load has a synthesised tone. The AudioContext starts on the first user gesture, as browsers require, and sleeps
 * whenever nothing sounds.
 */
export class ToyAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** What the background goes through: far off, its brightness is lost in the air. */
  private air: BiquadFilterNode | null = null;
  private distance = 0;
  private readonly clips = new ClipBank();
  private readonly loops = Object.fromEntries(LOOPS.map((n) => [n, { level: 0, pace: 0, playing: null, drop: null }])) as unknown as Record<Loop, LoopState>;
  /** Loops on their way out, till they've faded. */
  private readonly fading = new Set<LoopNodes>();
  muted = false;
  /**
   * A page driven by automation (Playwright's e2e suites, shot and clip scripts: `navigator.webdriver`) makes no
   * sound: everything is played as usual, at no volume, so a suite that counts sounds still counts them.
   */
  private readonly silent = typeof navigator !== "undefined" && navigator.webdriver === true;
  /** When the player last touched anything (performance.now(), ms): the background rests a while after (`ambience.ts`). */
  touchedAt = 0;

  /** When (performance.now(), ms) every one-shot so far will have died away. */
  private quietAt = 0;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // The context starts on a user gesture. Later gestures start it again if the system stopped it (iOS "interrupted"
    // by a call or Siri, or a first start the browser didn't count as a gesture): a sound played from a frame can't.
    const gesture = () => {
      this.touchedAt = performance.now();
      const fresh = !this.ctx;
      const ctx = this.ensure();
      if (!ctx || this.muted || document.hidden) return;
      if (fresh || ctx.state !== "running") this.wake(300);
      this.loadClips(ctx);
      if (fresh) for (const name of LOOPS) this.drive(name); // (what's in view was settled before there was a context)
    };
    for (const type of ["pointerdown", "pointerup", "keydown"]) window.addEventListener(type, gesture, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.sleep();
      else if (this.sounding) this.wake(0); // (the background and trains go on where they were)
    });
  }

  /** The one-shots and the trains, once, for a page that's heard (a driven one makes no sound, so it fetches none). */
  private loadClips(ctx: AudioContext): void {
    if (this.silent) return;
    for (const name of SHOT_NAMES) this.clips.want(ctx, name);
    for (const name of ENGINE_SOUNDS) this.clips.want(ctx, name, () => this.drive(name));
  }

  /** Is any loop sounding? (One asked for whose clip isn't there, or can't load, doesn't keep the context awake: its clip arriving wakes it.) */
  private get sounding(): boolean {
    return LOOPS.some((n) => this.loops[n].playing !== null);
  }

  /** About to sound for `ms`: the context is started if it sleeps, and kept awake until that and IDLE_SUSPEND_MS more have passed. (No per-frame work: one timer, armed while awake.) */
  private wake(ms: number): void {
    const ctx = this.ctx;
    if (!ctx || document.hidden) return;
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
    this.quietAt = Math.max(this.quietAt, performance.now() + ms);
    if (!this.sleepTimer) this.sleepTimer = setTimeout(this.sleepWhenQuiet, ms + IDLE_SUSPEND_MS);
  }

  private sleepWhenQuiet = (): void => {
    this.sleepTimer = null;
    // (A loop sounding holds it awake: checked again a while later.)
    const left = this.sounding ? IDLE_SUSPEND_MS : this.quietAt + IDLE_SUSPEND_MS - performance.now();
    if (left > 0) this.sleepTimer = setTimeout(this.sleepWhenQuiet, left);
    else this.sleep();
  };

  /** Suspend the context (its thread sleeps) until the next sound. */
  private sleep(): void {
    if (this.sleepTimer) clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
    this.quietAt = 0;
    if (this.ctx?.state === "running") void this.ctx.suspend().catch(() => {});
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === "undefined") return null;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    // (Rarely working: it's there for a busy moment on a busy map.)
    this.master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
    this.air = ctx.createBiquadFilter();
    this.air.type = "lowpass";
    this.air.Q.value = 0.5;
    this.air.frequency.value = airHz(this.distance);
    this.air.connect(this.master);
    return ctx;
  }

  private get volume(): number {
    return this.muted || this.silent ? 0 : 1.5;
  }

  /** Sound off or on (the button's own tap loads what's needed, if it was off from the start). */
  setMuted(m: boolean): void {
    if (this.muted === m) return;
    this.muted = m;
    if (this.master) this.master.gain.value = this.volume;
    for (const name of LOOPS) this.drive(name);
    for (const nodes of this.fading) this.cut(nodes);
    if (m) this.sleep();
    else if (this.ctx && !document.hidden) this.loadClips(this.ctx);
  }

  // One-shots.

  /** Each one-shot's last take, so the same one isn't heard twice running. */
  private readonly lastTake = new Map<Shot, number>();

  /**
   * Plays a one-shot at `volume` (1: its level in `MIX`), panned, at `rate` (1: as made). Gives back its gain, to fade
   * it, or null when nothing's heard (muted, hidden, too faint, or no context yet).
   */
  private shot(name: Shot, volume = 1, pan = 0, rate = 1): GainNode | null {
    const ctx = this.ctx;
    const { gain, tone } = MIX[name];
    const level = volume * gain;
    if (!ctx || !this.master || this.muted || document.hidden || level <= 0.001) return null;
    // Stopped by the system (iOS: Siri, an alarm): what's started now would wait, and all sound together once it's back.
    if ((ctx.state as string) === "interrupted") {
      this.wake(0);
      return null;
    }
    const out = ctx.createGain();
    out.gain.value = level;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    out.connect(panner).connect(this.master);
    const takes = this.clips.takes(name);
    if (takes.length === 0) {
      this.tone(ctx, out, tone[0] * rate, tone[1]);
      return out;
    }
    let take = Math.floor(Math.random() * takes.length);
    if (takes.length > 1 && take === this.lastTake.get(name)) take = (take + 1) % takes.length;
    this.lastTake.set(name, take);
    const src = ctx.createBufferSource();
    src.buffer = takes[take];
    src.playbackRate.value = rate;
    src.connect(out);
    src.start();
    this.wake((takes[take].duration / rate) * 1000);
    return out;
  }

  /** The stand-in for a clip that isn't there: one soft falling tone. */
  private tone(ctx: AudioContext, out: GainNode, freq: number, ring: number): void {
    this.wake(ring * 1000 + 50);
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + ring);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.6, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ring);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + ring + 0.02);
  }

  /** A little spread of pitch, so wood that knocks often doesn't sound canned. (Not for notes: they stay in tune.) */
  private vary(rate = 1): number {
    return rate * (0.96 + Math.random() * 0.08);
  }

  /** A button press: barely there. */
  tap(): void {
    this.shot("tap", 1, 0, this.vary());
  }

  /** Lifting a piece off the felt. */
  pickup(): void {
    this.shot("pickup", 1, 0, this.vary());
  }

  /** Putting a piece down: joined to track it seats with a click; loose, it lands on the felt. */
  putdown(snapped: boolean): void {
    this.shot(snapped ? "place" : "putdown", 1, 0, this.vary());
  }

  /** Drawing track: a ghost piece joins the line (a fingertip's tick). */
  drawTick(): void {
    this.shot("draw", 1, 0, this.vary());
  }

  /** A drawn line going down: each piece clicks in, a little higher along the line (`i` from its start). */
  lay(i: number): void {
    this.shot("lay", 1, 0, Math.min(1.3, 1 + i * 0.02));
  }

  /** Turning a piece in place. */
  rotate(): void {
    this.shot("rotate", 1, 0, this.vary());
  }

  /** "Nuh-uh": the landscape won't allow that. */
  refuse(): void {
    this.shot("refuse");
  }

  /** A switch's lever thrown by the player. */
  switchThrow(): void {
    this.shot("switch", 1, 0, this.vary());
  }

  private readonly softSwitches = new Gate(SOFT_SWITCH_GAP_MS);

  /** A switch thrown by a routed train, in view: soft, and at most one so often, so a busy layout doesn't clatter. True if it was heard. */
  softSwitchClunk(pan: number): boolean {
    if (!this.softSwitches.open(performance.now())) return false;
    this.shot("switch", 0.35, pan, this.vary());
    return true;
  }

  /** Cars coupling. */
  couple(volume: number, pan: number): void {
    this.shot("couple", volume, pan, this.vary());
  }

  /** A train nudging a buffer. */
  bump(volume: number, pan: number): void {
    this.shot("bump", volume, pan, this.vary());
  }

  crash(volume: number, pan: number): void {
    this.shot("crash", volume, pan, this.vary());
  }

  private readonly loads = new Gate(LOAD_GAP_MS);

  /** A crane's load set down, by the goods: of several together, one. */
  load(cargo: CargoKind, volume: number, pan: number): void {
    if (volume <= 0.02 || !this.loads.open(performance.now())) return;
    this.shot(loadSound(cargo), volume, pan, this.vary());
  }

  /** A train lift setting off or arriving. */
  lift(volume: number, pan: number): void {
    this.shot("lift", volume, pan, this.vary());
  }

  /** The player sends a train off. */
  depart(): void {
    this.shot("depart");
  }

  /** A level crossing's barriers coming down (callers rate-limit it: CrossingBells). */
  crossing(volume: number, pan: number): void {
    this.shot("crossing", volume, pan);
  }

  private lastWhistle = -Infinity;
  private lastWhistleVolume = 0;
  /** The last whistle's output, to fade when a nearer engine's cuts in over it. */
  private whistleOut: GainNode | null = null;

  /**
   * An engine passing a whistle post. `volume` and `pan` as `listen` hears the engine. Within 0.6 s of one only a
   * clearly louder (nearer) whistle is heard, and the one before it fades out under it. Returns whether it was heard.
   */
  whistle(volume: number, pan: number): boolean {
    const ctx = this.ctx;
    if (!ctx || this.muted || volume <= 0.02) return false;
    const now = performance.now();
    if (now - this.lastWhistle < 600) {
      if (volume < this.lastWhistleVolume * 1.4) return false;
      this.whistleOut?.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    }
    this.lastWhistle = now;
    this.lastWhistleVolume = volume;
    this.whistleOut = this.shot("whistle", volume, pan);
    return this.whistleOut !== null;
  }

  private readonly guards = new Gate(GUARD_WHISTLE_GAP_MS);

  /** A station guard's whistle as a train sets off from a big station: far off and soft, one so often at most. Returns whether it was heard. */
  guardWhistle(volume: number, pan: number): boolean {
    if (!this.ctx || this.muted || volume <= 0.05 || !this.guards.open(performance.now())) return false;
    return this.shot("guard-whistle", volume, pan) !== null;
  }

  private readonly sales = new Gate(SOLD_GAP_MS);

  /** Goods delivered to a town in view: a tiny muted note, one so often at most. Returns whether it was heard. */
  sold(volume: number, pan: number): boolean {
    if (volume <= 0.02 || !this.sales.open(performance.now())) return false;
    return this.shot("sold", volume, pan) !== null;
  }

  private newsAt = -Infinity;
  private newsRank = -1;
  private newsOut: GainNode | null = null;

  /**
   * Good news, wherever the camera is. Several things often happen at once (a town grows, which ticks a goal, which
   * pays): just after one, only a bigger one is heard, and the smaller fades under it. Returns whether it was heard.
   */
  news(kind: News): boolean {
    const now = performance.now();
    const rank = NEWS.indexOf(kind);
    if (now - this.newsAt < NEWS_GAP_MS) {
      if (rank <= this.newsRank) return false;
      if (this.ctx) this.newsOut?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    }
    this.newsAt = now;
    this.newsRank = rank;
    this.newsOut = this.shot(kind);
    return this.newsOut !== null;
  }

  // Loops: the background's layers and the trains.

  /** How far off the ground in view is (0 near, 1 zoomed right out): the background grows duller with it. */
  setDistance(far: number): void {
    if (Math.abs(far - this.distance) < HARDLY) return;
    this.distance = far;
    if (this.ctx) this.air?.frequency.setTargetAtTime(airHz(far), this.ctx.currentTime, LAYER_GLIDE_S);
  }

  /** A layer of the background at `level` (0 to 1: how much of it is in view). */
  setPlace(place: Place, level: number): void {
    this.setLoop(place, level, 0);
  }

  /** One kind of engine's rolling: `level` 0 to 1 from the number and size on screen of that kind's running engines, `pace` 0 to 1 (how fast they run, of top speed). */
  setEngine(kind: EngineSound, level: number, pace: number): void {
    this.setLoop(kind, level, pace);
  }

  /** (Called each frame trains run: a level and pace that've hardly changed do nothing.) */
  private setLoop(name: Loop, level: number, pace: number): void {
    const loop = this.loops[name];
    const lvl = Math.min(1, Math.max(0, level));
    const same = lvl === loop.level || (lvl > 0 && loop.level > 0 && Math.abs(lvl - loop.level) < HARDLY);
    if (same && (lvl === 0 || Math.abs(pace - loop.pace) < HARDLY)) return;
    loop.level = lvl;
    loop.pace = Math.min(1, Math.max(0, pace));
    this.drive(name);
  }

  /** End a loop at once and let its memory go. (A stop set for later never comes while the context sleeps.) */
  private cut(nodes: LoopNodes): void {
    this.fading.delete(nodes);
    nodes.src.onended = null;
    nodes.src.stop();
    nodes.src.disconnect();
    nodes.gain.disconnect();
    nodes.src.buffer = null;
  }

  /** Bring a loop to its level: started when there's none and its clip is there; at 0 faded out and stopped, so nothing keeps the context awake. */
  private drive(name: Loop): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.air) return;
    const loop = this.loops[name];
    const level = this.muted ? 0 : loop.level;
    const glide = isPlace(name) ? LAYER_GLIDE_S : ENGINE_GLIDE_S;
    const t = ctx.currentTime;
    if (level === 0) {
      if (loop.playing) {
        const nodes = loop.playing;
        loop.playing = null;
        if (this.muted) this.cut(nodes);
        else {
          this.wake(glide * 5000); // (heard fading, before the context sleeps)
          nodes.gain.gain.setTargetAtTime(0, t, glide);
          nodes.src.stop(t + glide * 5);
          this.fading.add(nodes);
          nodes.src.onended = () => this.fading.delete(nodes);
        }
      }
      if (isPlace(name) && !loop.drop) {
        loop.drop = setTimeout(() => {
          loop.drop = null;
          this.clips.drop(name);
        }, DROP_LAYER_MS);
      }
      return;
    }
    if (loop.drop) clearTimeout(loop.drop);
    loop.drop = null;
    const buffer = this.clips.takes(name)[0];
    if (!buffer) {
      if (!this.silent && !document.hidden) this.clips.want(ctx, name, () => this.drive(name));
      return;
    }
    this.wake(0);
    if (!loop.playing) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.loopStart = LOOP_MARGIN_S;
      src.loopEnd = LOOP_MARGIN_S + LOOP_S[name];
      src.connect(gain).connect(isPlace(name) ? this.air : this.master);
      // (From anywhere in it: two visits to the same place don't open alike.)
      src.start(0, LOOP_MARGIN_S + Math.random() * LOOP_S[name]);
      loop.playing = { gain, src };
    }
    loop.playing.gain.gain.setTargetAtTime(level * (isPlace(name) ? LAYER_GAIN[name] : ENGINE_GAIN), t, glide);
    if (!isPlace(name)) loop.playing.src.playbackRate.setTargetAtTime(0.85 + 0.25 * loop.pace, t, glide);
  }
}
