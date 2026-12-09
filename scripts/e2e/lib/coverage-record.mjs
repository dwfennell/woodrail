// Records which lines and functions of src/ an e2e suite runs, group by group: V8's block coverage of every page the
// suite opens (CDP `Profiler.startPreciseCoverage`), mapped back through the dev server's source maps to the lines of
// src/ and the functions they're in (lib/scopes.mjs). Loaded into a suite's process by `npm run e2e:affected --
// --record-coverage --run` (NODE_OPTIONS=--import=…, as lib/profile.mjs is); the selection reads what it writes
// (lib/coverage-pick.mjs). See docs/agents/e2e.md, "Picked by coverage".
//
// Env: E2E_COVERAGE (the directory to write to), E2E_COVERAGE_SUITE (the suite's name in affected.mjs's SUITES).
// Writes <dir>/<suite>/<group>.json (a suite without groups: group "all"): { suite, group, at, commit, files: { path:
// { blob, lines: "12-40,52", names: ["Economy.work", …] } } }. What a grouped suite runs before its first group (its
// boot) counts for every group. Only pages on the dev server are seen (a suite on a build sees no src/ file and writes
// nothing: it stays picked by RULES); its workers too.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lineScopes } from "./scopes.mjs";
import { inlineMap, originalLineOffsets, packLines } from "./sourcemap.mjs";

const DIR = process.env.E2E_COVERAGE;
const SUITE = process.env.E2E_COVERAGE_SUITE;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const script = process.argv[1] ?? "";
// (NODE_OPTIONS reaches npm, run.mjs and affected.mjs too: only a suite's own script records.)
const isSuite = /\/(tools|scripts)\/e2e\/[^/]+\.mjs$/.test(script) && !/\/(affected|ci)\.mjs$/.test(script);

/** group (null: before the first) → path → Set of covered lines. */
const buckets = new Map();
let current = null;
let marked = false;
/** Pages being recorded: { page, cdp }. */
const sessions = new Set();
/** path → { gen, orig, lineGen } | null, by script URL. */
const sources = new Map();
let pending = Promise.resolve();
let skipped = 0;

const bucket = (g) => {
  if (!buckets.has(g)) buckets.set(g, new Map());
  return buckets.get(g);
};

async function sourceOf(url) {
  if (sources.has(url)) return sources.get(url);
  let info = null;
  try {
    const path = decodeURIComponent(new URL(url).pathname).slice(1);
    const gen = await (await fetch(url)).text();
    const map = inlineMap(gen);
    if (map) {
      let orig = map.sourcesContent?.[0];
      if (orig == null) orig = readFileSync(join(ROOT, path), "utf8");
      info = { path, gen, orig, lineGen: originalLineOffsets(map, gen, orig) };
    }
  } catch {
    info = null;
  }
  sources.set(url, info);
  return info;
}

/** One take's coverage (scripts → functions → block ranges) into the current group's lines. */
async function add(result, group) {
  for (const s of result) {
    let u;
    try {
      u = new URL(s.url);
    } catch {
      continue;
    }
    if (!/^\/src\/.+\.(ts|tsx|js|mjs)$/.test(u.pathname)) continue;
    const info = await sourceOf(s.url);
    if (!info) continue;
    // (After the first take V8 reports only the functions run since the last, with the functions nested in them that
    // didn't run at count 0: a place outside every range reported didn't run.)
    const ranges = s.functions.flatMap((f) => f.ranges);
    if (ranges.some((r) => r.endOffset > info.gen.length)) {
      skipped++;
      continue;
    }
    ranges.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
    const status = new Uint8Array(info.gen.length + 1);
    for (const r of ranges) status.fill(r.count > 0 ? 1 : 2, r.startOffset, r.endOffset);
    const lines = bucket(group).get(info.path) ?? new Set();
    for (let L = 1; L < info.lineGen.length; L++) {
      const g = info.lineGen[L];
      if (g >= 0 && status[g] === 1) lines.add(L);
    }
    bucket(group).set(info.path, lines);
  }
}

/**
 * A page's workers (the track carver's, far detail's) record too: attached as they start, held until their profiler
 * is on (CDP's non-flat sessions, through the page's own: Playwright's sessions can't address a worker's).
 */
async function recordWorkers(entry) {
  const { cdp } = entry;
  const replies = new Map();
  let id = 1;
  cdp.on("Target.receivedMessageFromTarget", (e) => {
    let m;
    try {
      m = JSON.parse(e.message);
    } catch {
      return;
    }
    if (m.id && replies.has(m.id)) {
      replies.get(m.id)(m);
      replies.delete(m.id);
    }
  });
  cdp.on("Target.attachedToTarget", async (e) => {
    const sessionId = e.sessionId;
    const send = (method, params = {}) =>
      new Promise((res, rej) => {
        const i = id++;
        replies.set(i, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result)));
        cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id: i, method, params }) }).catch(rej);
      });
    try {
      if (e.targetInfo.type === "worker") {
        await send("Profiler.enable");
        await send("Profiler.startPreciseCoverage", { callCount: false, detailed: true });
        entry.workers.push({ send, sessionId });
      }
    } catch {
      /* gone already */
    } finally {
      send("Runtime.runIfWaitingForDebugger").catch(() => {});
    }
  });
  cdp.on("Target.detachedFromTarget", (e) => (entry.workers = entry.workers.filter((w) => w.sessionId !== e.sessionId)));
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
}

/** Take what each page (and its workers) ran since the last take (V8 resets its counts), into the current group. */
function take(entries = [...sessions]) {
  const group = current;
  const work = Promise.all(
    entries.flatMap((e) => [
      (async () => {
        try {
          const { result } = await e.cdp.send("Profiler.takePreciseCoverage");
          await add(result, group);
        } catch {
          /* the page is gone */
        }
      })(),
      ...e.workers.map(async (w) => {
        try {
          const { result } = await Promise.race([w.send("Profiler.takePreciseCoverage"), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 30_000))]);
          await add(result, group);
        } catch {
          /* the worker is gone */
        }
      }),
    ]),
  );
  pending = pending.then(() => work);
  return pending;
}

async function attach(page) {
  if (page.__coverage) return page;
  page.__coverage = true;
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.startPreciseCoverage", { callCount: false, detailed: true });
    const entry = { page, cdp, workers: [] };
    sessions.add(entry);
    await recordWorkers(entry);
    // (Before the page goes, or its scripts with a new document: take what it ran.)
    for (const name of ["close", "goto", "reload"]) {
      const fn = page[name].bind(page);
      page[name] = async (...a) => {
        await take([entry]);
        if (name === "close") sessions.delete(entry);
        return fn(...a);
      };
    }
  } catch {
    /* not a Chromium page */
  }
  return page;
}

function patchContext(ctx) {
  if (ctx.__coverage) return ctx;
  ctx.__coverage = true;
  ctx.on("page", (p) => attach(p));
  const newPage = ctx.newPage.bind(ctx);
  ctx.newPage = async (...a) => attach(await newPage(...a));
  const close = ctx.close.bind(ctx);
  ctx.close = async (...a) => {
    await take([...sessions].filter((e) => e.page.context() === ctx));
    return close(...a);
  };
  return ctx;
}

function patchBrowser(b) {
  const newContext = b.newContext.bind(b);
  b.newContext = async (...a) => patchContext(await newContext(...a));
  const newPage = b.newPage.bind(b);
  b.newPage = async (...a) => {
    const page = await newPage(...a);
    patchContext(page.context());
    return attach(page);
  };
  const close = b.close.bind(b);
  b.close = async (...a) => {
    await take();
    return close(...a);
  };
  return b;
}

/** Start a group (its name), or with null take what's run so far. Called by lib/groups.mjs. */
async function mark(name) {
  await take();
  if (name != null) {
    current = name;
    marked = true;
  }
}

/** Write each group's file (sync: on exit). */
function write(passed) {
  const setup = buckets.get(null) ?? new Map();
  const groups = marked ? [...buckets.keys()].filter((g) => g !== null) : ["all"];
  if (!marked && buckets.size) buckets.set("all", setup);
  let commit = "";
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    /* not a checkout */
  }
  const scopesOf = new Map();
  const blobOf = new Map();
  for (const g of groups) {
    const files = {};
    const paths = new Set([...setup.keys(), ...(buckets.get(g)?.keys() ?? [])]);
    for (const path of [...paths].sort()) {
      const lines = new Set([...(setup.get(path) ?? []), ...(buckets.get(g)?.get(path) ?? [])]);
      const info = [...sources.values()].find((s) => s?.path === path);
      if (!info) continue;
      if (!scopesOf.has(path)) {
        let names = null;
        try {
          names = lineScopes(path, info.orig);
        } catch {
          /* won't parse */
        }
        scopesOf.set(path, names);
        let blob = null;
        try {
          // (Written into git's objects, so a later diff can carry these line numbers forward.)
          // (Never empty, and timed: git once waited on a stdin node never closed, and the suite with it for 8 h.)
          if (info.orig) blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: ROOT, input: info.orig, encoding: "utf8", timeout: 20000 }).trim();
        } catch {
          /* not a checkout */
        }
        blobOf.set(path, blob);
      }
      const names = scopesOf.get(path);
      files[path] = { blob: blobOf.get(path), lines: packLines(lines), names: names ? [...new Set([...lines].map((L) => names[L]))].sort() : [] };
    }
    if (!Object.keys(files).length) continue;
    const out = join(DIR, SUITE, `${g}.json`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(`${out}.${process.pid}.tmp`, JSON.stringify({ suite: SUITE, group: g, at: new Date().toISOString(), commit, passed, files }));
    renameSync(`${out}.${process.pid}.tmp`, out);
  }
  console.log(`(coverage: ${groups.length} group${groups.length === 1 ? "" : "s"} of ${SUITE} written to ${DIR}${skipped ? `; ${skipped} scripts skipped, their text not the page's` : ""})`);
}

if (DIR && SUITE && isSuite) {
  const require = createRequire(join(ROOT, "package.json"));
  const pw = require("playwright-core");
  const launch = pw.chromium.launch.bind(pw.chromium);
  pw.chromium.launch = async (...a) => patchBrowser(await launch(...a));
  globalThis.__e2eCoverageMark = mark;
  // (Every few seconds too: a page that navigates by itself drops its old scripts' counts.)
  setInterval(() => take(), 10_000).unref();
  // (A suite that ends by process.exit with its pages open: take theirs first, for up to 20 s.)
  const exit = process.exit.bind(process);
  let exiting = false;
  process.exit = (code) => {
    if (exiting) return exit(code);
    exiting = true;
    void Promise.race([take(), new Promise((r) => setTimeout(r, 20_000))]).finally(() => exit(code));
  };
  // (Whether the suite passed: one that failed may have stopped short of what it runs, so `RULES` pick it too.)
  process.on("exit", (code) => write(code === 0));
}
