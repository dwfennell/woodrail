// The game's own JavaScript in a CPU profile (a CDP `Profiler` profile of the page), by where each sample landed:
// - `own`: in the game's code (a script served from the page's origin: the game, three and the rest of its bundle), or
//   in a native function it called (a WebGL call, a DOM write: the sample's nearest scripted caller is the game's);
// - `gc`: the garbage collector (the game's allocations, mostly);
// - `program`: the browser's own work on the main thread outside any script (SwiftShader's share where it draws in
//   software, compositing, input), not the game's;
// - `other`: scripts not the game's (the perf harness's own instrumentation, Playwright's evaluations).
// In ms. `own` is what a phone's CPU pays for the game's JavaScript whatever draws the frames, so it's the measure that
// means the same on a machine with a GPU and in a cloud container (where `mainThreadPct` is mostly `program`:
// docs/agents/perf.md, Reading the numbers).
export function ownJs(profile, origin) {
  const byId = new Map(profile.nodes.map((x) => [x.id, x]));
  const parent = new Map();
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  // Each node's class (memoised: a node's nearest scripted caller is its parent's when it has no script of its own).
  const cls = new Map();
  const classOf = (id) => {
    if (cls.has(id)) return cls.get(id);
    const x = byId.get(id);
    const name = x.callFrame.functionName;
    const url = x.callFrame.url;
    let c;
    if (name === "(idle)" || name === "(root)") c = "idle";
    else if (name === "(program)") c = "program";
    else if (name === "(garbage collector)") c = "gc";
    else if (url) c = url.startsWith(origin) ? "own" : "other";
    else {
      // A native function or builtin: whose script called it.
      const p = parent.get(id);
      const pc = p === undefined ? "other" : classOf(p);
      c = pc === "idle" || pc === "program" || pc === "gc" ? "other" : pc;
    }
    cls.set(id, c);
    return c;
  };
  const out = { own: 0, gc: 0, program: 0, other: 0 };
  const dt = profile.timeDeltas;
  for (let i = 0; i < profile.samples.length; i++) {
    const c = classOf(profile.samples[i]);
    if (c !== "idle") out[c] += (dt[i] ?? 0) / 1000;
  }
  return out;
}
