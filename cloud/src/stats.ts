/**
 * POST /v1/stats: a batch of play stats (the game's side is src/stats/stats.ts): either under a device's random id,
 * from a player who said yes ("Help improve Woodrail"), or plain counts with no id at all (`anon`: starts, goals and
 * minutes, no errors), kept under the index "anon". Each event is one data point in Workers Analytics Engine (binding `STATS`),
 * read with its SQL API (see docs/stats.md). Nothing is kept here: no R2, no logs of the body.
 *
 * Any page may send (it's write-only and anonymous, and itch serves every game from one shared origin). A batch is
 * checked and trimmed: a malformed one is turned away, unknown events are skipped, strings are cut short.
 */
import { readCapped } from "./body";

/** A batch's largest size (bytes). */
export const MAX_STATS_BYTES = 16 * 1024;
/** Events a batch at most (the game sends 50 at most). */
export const MAX_STATS_EVENTS = 50;

export interface StatsEnv {
  /** Unset (not configured): batches are accepted and dropped. */
  STATS?: AnalyticsEngineDataset;
}

const ID = /^[0-9a-f]{16}$/;
/** Plain counts' index: every one shares it, so none can be told apart. */
export const ANON = "anon";
/** The languages kept: those the game is offered in (scripts/stats-languages.test.mjs holds the two together). */
export const STATS_LANGUAGES: readonly string[] = ["en", "de", "fr", "es"];
/** A batch's language: one of those, "other" for anything else, "" from a build that sends none. */
const language = (v: unknown): string => (v === undefined ? "" : typeof v === "string" && STATS_LANGUAGES.includes(v) ? v : "other");
const word = (v: unknown, max = 24): string => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * One data point per event. blobs: [event, mode, detail (goal or step id, or error), build, host, device,
 * language played in, the browser's language]; doubles:
 * [value (goal count, minutes), fresh (1/0) on a start, goals done on an end, active minutes on an end, 1 when an end
 * carries active minutes (builds before them send none)]; index: the device's random id (so players can be counted, and sampled
 * together), or "anon" for plain counts.
 */
export function points(batch: unknown): AnalyticsEngineDataPoint[] | null {
  if (typeof batch !== "object" || batch === null) return null;
  const b = batch as Record<string, unknown>;
  const anon = b.anon === true;
  if (anon && b.id !== undefined) return null; // (counts carry no id)
  if ((!anon && (typeof b.id !== "string" || !ID.test(b.id))) || !Array.isArray(b.events) || b.events.length > MAX_STATS_EVENTS) return null;
  const index = anon ? ANON : (b.id as string);
  const common = [word(b.build), word(b.host), word(b.device), language(b.lang), language(b.browser)];
  const out: AnalyticsEngineDataPoint[] = [];
  for (const raw of b.events) {
    if (typeof raw !== "object" || raw === null) continue;
    const ev = raw as Record<string, unknown>;
    switch (ev.e) {
      case "start":
        out.push({ indexes: [index], blobs: ["start", word(ev.mode), "", ...common], doubles: [0, ev.fresh === true ? 1 : 0] });
        break;
      case "goal":
        out.push({ indexes: [index], blobs: ["goal", "game", word(ev.id, 64), ...common], doubles: [num(ev.n), 0] });
        break;
      case "step":
        // (A moment between goals the player doesn't see, once a railway: src/stats/steps.ts.)
        if (typeof ev.id !== "string" || ev.id === "") break;
        out.push({ indexes: [index], blobs: ["step", "game", word(ev.id, 48), ...common], doubles: [0, 0] });
        break;
      case "end":
      {
        // (doubles[1]: the goals done by then, Game mode: where a stretch of play stopped. doubles[2]: of the minutes,
        // the time someone was at it; doubles[3] says the build sent it, so an older build's 0 isn't read as idle.)
        const minutes = Math.min(num(ev.minutes), 24 * 60);
        const sent = typeof ev.active === "number" && Number.isFinite(ev.active);
        out.push({ indexes: [index], blobs: ["end", word(ev.mode), "", ...common], doubles: [minutes, Math.min(num(ev.goals), 200), sent ? Math.max(0, Math.min(num(ev.active), minutes)) : 0, sent ? 1 : 0] });
        break;
      }
      case "error":
        if (anon) break; // (not a count)
        out.push({ indexes: [index], blobs: ["error", "", word(ev.msg, 200), ...common], doubles: [0, 0] });
        break;
    }
  }
  return out;
}

export async function handleStats(request: Request, env: StatsEnv, cors: Record<string, string>): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" } });
  }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });
  const len = Number(request.headers.get("Content-Length") ?? "0");
  if (len > MAX_STATS_BYTES) return new Response("Too large", { status: 413, headers: cors });
  const bytes = await readCapped(request, MAX_STATS_BYTES);
  if (!bytes) return new Response("Too large", { status: 413, headers: cors });
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return new Response("Not JSON", { status: 400, headers: cors });
  }
  const pts = points(parsed);
  if (pts === null) return new Response("Malformed batch", { status: 400, headers: cors });
  for (const p of pts) env.STATS?.writeDataPoint(p);
  return new Response(null, { status: 204, headers: cors });
}
