/**
 * Railway snapshots ("Help improve Woodrail", docs/stats.md): now and then, the railway of a player who shares stats
 * and their railway, to see what people build. The map is the "Copy map for a bug report" text, so a snapshot opens
 * with `npm run replay` or `#load=`. The Worker's side is cloud/src/snapshots.ts.
 *
 * Game mode only, and only once the player has joined two towns and put an engine on the track (`SNAPSHOT_AFTER`): a
 * game opened and left sends nothing. Then one a minute (`SETTLE_MS`) after a goal ticks, of the railway as it is then
 * (goals ticked in that minute share it: a new game ticks several in seconds), and one a minute into a stretch of
 * building at most every `BUILD_EVERY_MS`. `MAX_PER_DAY` in any 24 hours, counted only when the Worker took one, so a
 * player who keeps playing keeps sending (the Worker keeps a device's newest). Nothing on a timer of its own: an idle
 * game sends nothing.
 */
import type { Stats } from "./stats";

/** The goals done before any snapshot. */
export const SNAPSHOT_AFTER: readonly string[] = ["join-two", "place-train"];
/**
 * Snapshots a device sends in any 24 hours at most. A keen player (5 to 12 hours a day) builds for a snapshot every 15
 * minutes; 8 is one every hour or two of their play. A map is 14 KB on average, 50 KB for a big one, and the Worker
 * keeps a device's newest 60 (cloud/src/snapshots.ts `KEEP_PER_DEVICE`): a week of a keen player's days, 3 MB at most.
 */
export const MAX_PER_DAY = 8;
export const DAY_MS = 24 * 60 * 60_000;
/** A snapshot for building (not a goal) this often at most (ms). */
export const BUILD_EVERY_MS = 15 * 60_000;
/** How long a snapshot waits after the goal or edit that asked for it, to take in what follows (ms). */
export const SETTLE_MS = 60_000;

/** The times (ms) of the snapshots the Worker took in the last day, as JSON. (`woodrail.stats.maps.sent`, the count
 * of the old lifetime cap, is no longer read.) */
const TIMES_KEY = "woodrail.stats.maps.times";

export interface SnapshotDeps {
  stats: Pick<Stats, "shareMaps" | "deviceId" | "about" | "url">;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  /** The railway as map text, saved first; null when it isn't Game mode's (or can't be read). */
  mapText(): Promise<string | null>;
  /** Posts it: true when the Worker took it (2xx). */
  send(url: string, body: string): Promise<boolean>;
  now(): number;
  later(fn: () => void, ms: number): unknown;
}

export class Snapshots {
  private lastAt = -Infinity;
  /** A snapshot waiting its minute: why, the goals done then, and the gate. */
  private pending: { why: string; goals: () => number; done: (id: string) => boolean } | null = null;
  private busy = false;
  /** The day's times when storage can't hold them. */
  private kept: number[] = [];

  constructor(private readonly d: SnapshotDeps) {}

  /** The times of the snapshots taken in the last day. */
  private get times(): number[] {
    const since = this.d.now() - DAY_MS;
    let all = this.kept;
    try {
      const raw = this.d.storage?.getItem(TIMES_KEY);
      if (raw) {
        const got: unknown = JSON.parse(raw);
        if (Array.isArray(got)) all = got.filter((t): t is number => typeof t === "number");
      }
    } catch {
      // unreadable: the ones kept here
    }
    return all.filter((t) => t > since);
  }

  private took(): void {
    this.kept = [...this.times, this.d.now()];
    try {
      this.d.storage?.setItem(TIMES_KEY, JSON.stringify(this.kept));
    } catch {
      // storage unavailable: kept here for this session
    }
  }

  /** Would one go now: shared, under the day's cap, and the player far enough in? */
  private ready(done: (id: string) => boolean): boolean {
    return this.d.stats.shareMaps && this.d.stats.url !== "" && this.times.length < MAX_PER_DAY && SNAPSHOT_AFTER.every(done);
  }

  /** A goal ticked (Game mode): `done` says which goals are done now, `n` how many. One a minute on, with any others. */
  goal(id: string, done: (id: string) => boolean, n: () => number): void {
    if (this.pending) {
      this.pending = { why: `goal:${id}`, goals: n, done };
      return;
    }
    if (this.ready(done)) this.wait(`goal:${id}`, n, done);
  }

  /** The player changed the railway (Game mode): a snapshot a minute on, if the last was a while ago. */
  edited(done: (id: string) => boolean, n: () => number): void {
    if (this.pending || this.d.now() - this.lastAt < BUILD_EVERY_MS || !this.ready(done)) return;
    this.wait("building", n, done);
  }

  private wait(why: string, goals: () => number, done: (id: string) => boolean): void {
    this.pending = { why, goals, done };
    this.d.later(() => {
      const p = this.pending;
      this.pending = null;
      if (p && this.ready(p.done)) void this.take(p.why, p.goals());
    }, SETTLE_MS);
  }

  private async take(why: string, goals: number): Promise<void> {
    const id = this.d.stats.deviceId();
    if (this.busy || id === null) return;
    this.busy = true;
    try {
      const map = await this.d.mapText();
      if (map === null) return;
      this.lastAt = this.d.now();
      if (await this.d.send(`${this.d.stats.url}/v1/snapshots`, JSON.stringify({ id, map, goals, why, ...this.d.stats.about }))) this.took();
    } catch {
      // Not sent: a snapshot is never worth a retry.
    } finally {
      this.busy = false;
    }
  }
}
