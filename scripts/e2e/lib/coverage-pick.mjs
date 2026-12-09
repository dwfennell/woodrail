// Picking e2e suites (and groups) by what they ran: lib/coverage-record.mjs's recordings, and a diff's lines. Used by
// scripts/e2e/affected.mjs for a code file under src/ that some recording ran; see docs/agents/e2e.md, "Picked by
// coverage".
//
// A changed line of the merge base's file (one taken out or changed) picks the units (a suite, or a suite's group) that
// ran it. A line put in picks the units that ran the lines on either side of it in the same function: what runs around
// it would run it. A line put in a function the base hadn't got picks nothing by itself (a new function runs only if
// something calls it, and that call is a changed line too). Lines with no code (comments, imports, types) pick nothing.
//
// A recording is of some earlier commit: its line numbers are carried to the merge base's through git's diff of the
// two (the blobs); a line changed between the two, or a file git hasn't got, falls back to the recording's function
// names (lib/scopes.mjs): the units that ran that function at all.
//
// A line nearly every suite runs (the boot, the frame) would pick nearly all of them, and any one of them tests it as
// well as another: such a line (run by at least COMMON_SHARE of the recorded suites) picks the smoke set and the
// COMMON_PICKS units that ran the most of the code around it (NEAR lines, its rarer lines counting most), not all of
// them. A hot path (Economy.work, a tick) is run by about half the suites: those few, and the nightly run of every
// suite, stand for the rest. E2E_COMMON_SHARE=1 picks every unit that ran it.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MODULE, lineScopes, quietLines, runtimeLines, scopesOf } from "./scopes.mjs";
import { unpackLines } from "./sourcemap.mjs";

export const COMMON_SHARE = Number(process.env.E2E_COMMON_SHARE) || 0.35;
export const COMMON_PICKS = 3;
/** A common line's neighbourhood, for who tests it most closely (lines either side, in its function). */
export const NEAR = 25;

/**
 * Where recordings live: E2E_COVERAGE_DIR, else `e2e-coverage/` in git's own directory (the main checkout's .git: one
 * for every worktree, never committed, never in `git status`).
 */
export function coverageDir(root) {
  if (process.env.E2E_COVERAGE_DIR) return process.env.E2E_COVERAGE_DIR;
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
    return join(common, "e2e-coverage");
  } catch {
    return join(root, ".e2e-coverage");
  }
}

/**
 * The recordings in `dir` → { units: Map<unit, { suite, group, at }>, byFile: Map<path, [{ unit, blob, lines, names }]>,
 * recorded: Map<suite, Set<group>> }. A unit is "suite" (no groups) or "suite:group". `suites` (affected.mjs's SUITES)
 * leaves out recordings of suites that are gone or marked `coverage: false`.
 */
export function loadCoverage(dir, suites) {
  const out = { dir, units: new Map(), byFile: new Map(), recorded: new Map() };
  if (!existsSync(dir)) return out;
  for (const suite of readdirSync(dir)) {
    if (!suites[suite] || suites[suite].coverage === false) continue;
    let files;
    try {
      files = readdirSync(join(dir, suite)).filter((f) => f.endsWith(".json"));
    } catch {
      continue;
    }
    for (const f of files) {
      let rec;
      try {
        rec = JSON.parse(readFileSync(join(dir, suite, f), "utf8"));
      } catch {
        continue;
      }
      addRecord(out, rec);
    }
  }
  return out;
}

/** Add one recording (as coverage-record.mjs writes it) to what loadCoverage returns. */
export function addRecord(cov, rec) {
  const unit = rec.group === "all" ? rec.suite : `${rec.suite}:${rec.group}`;
  cov.units.set(unit, { suite: rec.suite, group: rec.group, at: rec.at });
  // (A recording of a run that failed may have stopped short: what it ran counts, but it isn't taken for the whole of
  // what the suite runs, so `RULES` pick it too. Under the recorder's block counters a suite that waits on game time
  // runs several times slower: situation-help 22 min, not 2, and history failed.)
  if (rec.passed === false) {
    if (!cov.failed) cov.failed = new Set();
    cov.failed.add(unit);
  } else {
    if (!cov.recorded.has(rec.suite)) cov.recorded.set(rec.suite, new Set());
    cov.recorded.get(rec.suite).add(rec.group);
  }
  for (const [path, f] of Object.entries(rec.files)) {
    if (!cov.byFile.has(path)) cov.byFile.set(path, []);
    cov.byFile.get(path).push({ unit, blob: f.blob, packed: f.lines, lines: null, names: new Set(f.names) });
  }
  return cov;
}

/** git's id for a blob of `text`. */
export const blobId = (text) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

/** A unified diff's hunks (-U0): [{ oldStart, oldCount, newStart, newCount }]. */
export function hunksOf(diff) {
  const out = [];
  for (const m of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm))
    out.push({ oldStart: Number(m[1]), oldCount: m[2] === undefined ? 1 : Number(m[2]), newStart: Number(m[3]), newCount: m[4] === undefined ? 1 : Number(m[4]) });
  return out;
}

/** Hunks from `a` to `b` → (a line of b → that line in a, or null where the two differ). */
export function lineMapper(hunks) {
  return (L) => {
    let delta = 0;
    for (const h of hunks) {
      if (h.newCount && L >= h.newStart && L < h.newStart + h.newCount) return null;
      // (The first unchanged line after the hunk, in each.)
      const bAfter = h.newCount ? h.newStart + h.newCount : h.newStart + 1;
      const aAfter = h.oldCount ? h.oldStart + h.oldCount : h.oldStart + 1;
      if (L < bAfter) return L + delta;
      delta = aAfter - bAfter;
    }
    return L + delta;
  };
}

/** Lines of `text` that hold code: mapped by the TypeScript-stripped output, and no import or type. */
function codeLines(path, text) {
  const runtime = runtimeLines(path, text);
  const quiet = quietLines(path, text);
  const n = text.split("\n").length;
  const out = new Set();
  for (let L = 1; L <= n; L++) if ((runtime ? runtime.has(L) : true) && !quiet.has(L)) out.add(L);
  return out;
}

/**
 * What a change to a file touches, in the merge base's terms: { lines: base lines whose code changed, or that stand
 * either side of code put in (in the same function), scopes: base functions whose new code has no such neighbour,
 * added: functions the base hadn't got (picked by their callers) }.
 */
export function touched(path, before, after, hunks) {
  const beforeCode = codeLines(path, before);
  const afterCode = codeLines(path, after);
  const beforeScopes = lineScopes(path, before);
  const afterScopes = lineScopes(path, after);
  const known = new Set([MODULE, ...scopesOf(path, before).map((s) => s.name)]);
  const lines = new Set();
  const scopes = new Set();
  const added = new Set();
  const nBefore = before.split("\n").length;
  const beforeLines = before.split("\n");
  // (A line of closing brackets alone is no place to stand for: it runs with whatever it closes.)
  const anchor = (L) => beforeCode.has(L) && !/^[\s})\];,]*$/.test(beforeLines[L - 1]);
  for (const h of hunks) {
    const changed = new Set();
    for (let L = h.oldStart; L < h.oldStart + h.oldCount; L++) if (beforeCode.has(L)) (lines.add(L), changed.add(beforeScopes[L]));
    // (Code put in, in a function none of the hunk's own lines of the base were in: the base's lines either side of
    // the hunk, in that function.)
    const put = [];
    for (let L = h.newStart; L < h.newStart + h.newCount; L++) if (afterCode.has(L)) put.push(afterScopes[L]);
    for (const scope of new Set(put)) {
      if (!known.has(scope)) {
        added.add(scope);
        continue;
      }
      if (changed.has(scope)) continue;
      let found = false;
      const lo = h.oldCount === 0 ? h.oldStart : h.oldStart - 1;
      const hi = h.oldCount === 0 ? h.oldStart + 1 : h.oldStart + h.oldCount;
      for (let L = lo; L >= 1; L--)
        if (anchor(L) && beforeScopes[L] === scope) {
          lines.add(L);
          found = true;
          break;
        }
      for (let L = hi; L <= nBefore; L++)
        if (anchor(L) && beforeScopes[L] === scope) {
          lines.add(L);
          found = true;
          break;
        }
      if (!found) scopes.add(scope);
    }
  }
  return { lines, scopes, added, beforeScopes };
}

/** git's -U0 diff of two blobs, as hunks (null if git hasn't got one of them). */
export function gitBlobHunks(root) {
  const memo = new Map();
  return (a, b) => {
    const key = `${a}..${b}`;
    if (!memo.has(key)) {
      try {
        memo.set(key, hunksOf(execFileSync("git", ["diff", "-U0", "--no-color", a, b], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] })));
      } catch {
        memo.set(key, null);
      }
    }
    return memo.get(key);
  };
}

/**
 * The units that ran a changed file's touched code: { perLine: [{ line, scope, units, depth }], byScope: [{ scope,
 * units }], added, units: Set }. `depth`: unit → how much of the code around the line it ran (NEAR lines either
 * side, in its function), its rarer lines counting most (each 1 / the units that ran it): who tests this code most
 * closely, for a line too many units run (`targetsOf`). `blobHunks(recordedBlob, baseBlob)`: the diff from a recording's copy to the base's (hunks or
 * null).
 */
export function unitsTouching(cov, path, before, after, hunks, blobHunks) {
  const t = touched(path, before, after, hunks);
  const base = blobId(before);
  const recs = cov.byFile.get(path) ?? [];
  const perLine = [];
  // (A recording's line for a base line: the same if it's of the base's copy, else carried by git's diff; null if
  // git can't say.)
  const mappers = new Map();
  const atOf = (r, line) => {
    if (r.blob === base) return line;
    if (!mappers.has(r)) {
      const h = r.blob ? blobHunks(r.blob, base) : null;
      mappers.set(r, h ? lineMapper(h) : null);
    }
    const m = mappers.get(r);
    return m ? m(line) : null;
  };
  const depthOf = new Map();
  const depth = (line, scope) => {
    if (!depthOf.has(line)) {
      const runs = new Map();
      for (let L = Math.max(1, line - NEAR); L <= line + NEAR && L < t.beforeScopes.length; L++) {
        if (t.beforeScopes[L] !== scope) continue;
        const by = [];
        for (const r of recs) {
          const at = atOf(r, L);
          if (at != null && r.lines.has(at)) by.push(r.unit);
        }
        for (const u of by) runs.set(u, (runs.get(u) ?? 0) + 1 / by.length);
      }
      depthOf.set(line, runs);
    }
    return depthOf.get(line);
  };
  for (const r of recs) r.lines ??= unpackLines(r.packed);
  for (const line of [...t.lines].sort((a, b) => a - b)) {
    const scope = t.beforeScopes[line];
    const units = new Set();
    for (const r of recs) {
      const at = atOf(r, line);
      if (at != null ? r.lines.has(at) : r.names.has(scope)) units.add(r.unit);
    }
    perLine.push({ line, scope, units, depth: depth(line, scope) });
  }
  const byScope = [...t.scopes].map((scope) => ({ scope, units: new Set(recs.filter((r) => r.names.has(scope)).map((r) => r.unit)) }));
  return { perLine, byScope, added: [...t.added], units: new Set([...perLine, ...byScope].flatMap((x) => [...x.units])) };
}

/**
 * Units → targets for affected.mjs ("suite" or "suite:group"), with the common lines' rule: a line (or function) run by
 * COMMON_SHARE of the recorded suites gets `smoke` and the COMMON_PICKS units that test its function most closely
 * (`depth`; the quickest first among equals, `minutesOf(unit)`). Returns { targets: Set, common: [line or scope, …] }.
 */
export function targetsOf(cov, hits, { smoke, minutesOf }) {
  const targets = new Set();
  const common = [];
  const suitesRecorded = cov.recorded.size;
  for (const h of [...hits.perLine, ...hits.byScope]) {
    const suites = new Set([...h.units].map((u) => cov.units.get(u).suite));
    if (suitesRecorded && suites.size >= Math.max(2, COMMON_SHARE * suitesRecorded)) {
      common.push(h.line ?? h.scope);
      smoke.forEach((s) => targets.add(s));
      const d = (u) => h.depth?.get(u) ?? 0;
      [...h.units].sort((a, b) => d(b) - d(a) || minutesOf(a) - minutesOf(b) || a.localeCompare(b)).slice(0, COMMON_PICKS).forEach((u) => targets.add(u));
    } else h.units.forEach((u) => targets.add(u));
  }
  return { targets, common };
}
