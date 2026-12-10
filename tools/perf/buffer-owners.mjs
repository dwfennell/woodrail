// Who owns a heap snapshot's ArrayBuffer memory (tools/perf/memory.mjs --snapshots writes them), by the nearest named
// owner: a `…View`'s (or Game's, or a library's) property, or a module's variable. Unlike buffers.mjs, which follows
// each backing store's first retainer (and so names three's renderer internals, `bindingStates` above all, or the
// scene's children for arrays a view's cache also holds), this searches up the retainers for the closest owner and
// leaves out three's own bookkeeping (the renderer's binding states and render lists), children's `parent` links, and
// a geometry's own listeners (a closure holding it). Arrays with no owner within 24 steps are mostly attributes only
// three's binding states hold: geometry let go without `dispose()`, its GPU buffers kept for good.
//
// Caches share arrays (a cache's sources and what's drawn from them), so the nearest owner isn't what letting go would
// free: `--freed "var a+var b,Class.prop"` says that, each group cut at once (reachability from the roots).
// Use an unminified build (`vite build --minify false`) for names.
//
//   node tools/perf/buffer-owners.mjs <file.heapsnapshot> [--top 40] [--trace <owner>|unowned] [--freed <groups>]
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i === -1 ? d : args[i + 1];
};
const TOP = Number(opt("top", 40));
/** Print the path of a few arrays found under this owner (`Class.prop`). */
const TRACE = opt("trace", null);
let traced = 0;
const snap = JSON.parse(readFileSync(args[0], "utf8"));
const meta = snap.snapshot.meta;
const NF = meta.node_fields.length;
const EF = meta.edge_fields.length;
const nodeTypes = meta.node_types[0];
const edgeTypes = meta.edge_types[0];
const nT = meta.node_fields.indexOf("type");
const nN = meta.node_fields.indexOf("name");
const nS = meta.node_fields.indexOf("self_size");
const nE = meta.node_fields.indexOf("edge_count");
const eT = meta.edge_fields.indexOf("type");
const eN = meta.edge_fields.indexOf("name_or_index");
const eTo = meta.edge_fields.indexOf("to_node");
const { nodes, edges, strings } = snap;
const count = nodes.length / NF;
const firstEdge = new Uint32Array(count + 1);
for (let i = 0, e = 0; i < count; i++) {
  firstEdge[i] = e;
  e += nodes[i * NF + nE] * EF;
}
firstEdge[count] = edges.length;
const name = (i) => strings[nodes[i * NF + nN]];
const type = (i) => nodeTypes[nodes[i * NF + nT]];
const edgeName = (e) => {
  const t = edgeTypes[edges[e + eT]];
  return t === "element" || t === "hidden" ? `[${edges[e + eN]}]` : strings[edges[e + eN]];
};
/** three's own bookkeeping, and links up the scene graph: not owners. */
const SKIP_EDGES = new Set(["parent", "bindingStates", "renderItems", "currentState", "opaque", "transmissive", "transparent", "object", "_listeners", "__proto__", "constructor"]);
const retainers = Array.from({ length: count }, () => []);
for (let i = 0; i < count; i++) {
  for (let e = firstEdge[i]; e < firstEdge[i + 1]; e += EF) {
    const t = edgeTypes[edges[e + eT]];
    if (t === "weak" || t === "shortcut") continue;
    if (SKIP_EDGES.has(edgeName(e))) continue;
    retainers[edges[e + eTo] / NF].push([i, e]);
  }
}
// Closures' source positions (script id, line, column), for `--trace`.
const locs = new Map();
const LF = meta.location_fields?.length ?? 4;
for (let i = 0; i < (snap.locations?.length ?? 0); i += LF) locs.set(snap.locations[i] / NF, `@script ${snap.locations[i + 1]}:${snap.locations[i + LF - 2] + 1}:${snap.locations[i + LF - 1] + 1}`);
const where = (i) => (locs.has(i) ? ` ${locs.get(i)}` : "");
const OWNER = /(View|Views|Library|Game|Stage|Cache|Lab|Show|Hand|Marks|Motes)$/;

/**
 * Is anything holding this (a closure's scope) other than a cycle back through what's left out (a geometry's own
 * `dispose` listener holds the geometry: that's not who keeps it)? Up a few levels: dead ends all round means no.
 */
const heldMemo = new Map();
function held(start) {
  if (heldMemo.has(start)) return heldMemo.get(start);
  const seen = new Set([start]);
  let frontier = [start];
  for (let d = 0; d < 10 && frontier.length; d++) {
    const next = [];
    // (Up to a geometry is back round the cycle: its listeners, kept in its properties' store, hold the scope.)
    for (const c of frontier) for (const [n] of retainers[c]) if (!seen.has(n) && !/Geometry$/.test(name(n))) (seen.add(n), next.push(n));
    frontier = next;
  }
  const yes = frontier.length > 0;
  heldMemo.set(start, yes);
  return yes;
}

function owner(start) {
  // Breadth first up the retainers: the nearest named owner.
  const seen = new Map([[start, null]]);
  let frontier = [start];
  for (let depth = 0; depth < 24 && frontier.length; depth++) {
    const next = [];
    for (const cur of frontier) {
      for (const [n, e] of retainers[cur]) {
        if (seen.has(n)) continue;
        seen.set(n, cur);
        const nm = name(n);
        const en = edgeName(e);
        const path = () => {
          const out = [`${nm}.${en}`];
          for (let c = cur; c !== null && c !== undefined; c = seen.get(c)) out.push(`${type(c)}:${name(c)}`);
          return out.join(" < ");
        };
        if (TRACE && traced < 3 && (TRACE === `var ${en}` ? nm.startsWith("system / Context") : type(n) === "object" && TRACE === `${nm}.${en}`)) {
          traced++;
          // (A closure's variable: the functions that hold its scope, and their scopes' holders.)
          const holders = retainers[n].map(([h, he]) => `${type(h)}:${name(h)}.${edgeName(he)}${where(h)}`).slice(0, 6);
          const vars = [];
          for (let x = firstEdge[n]; x < firstEdge[n + 1]; x += EF) vars.push(edgeName(x));
          console.log(path(), "\n   held by:", holders.join(", "), "\n   its scope's variables:", vars.filter((v) => !/^\[/.test(v)).slice(0, 20).join(", "));
        }
        if (type(n) === "object" && OWNER.test(nm) && nm !== "Object") return `${nm}.${en}`;
        if (nm.startsWith("system / Context") && !held(n)) continue;
        if (nm.startsWith("system / Context") && type(n) !== "synthetic" && !/^\[/.test(en) && en !== "this") return `var ${en}`;
        if (nm === "Scene" && en === "children") return "Scene (no view)";
        next.push(n);
      }
    }
    frontier = next;
  }
  if (TRACE === "unowned" && traced < 4) {
    traced++;
    // (The first chain up, as buffers.mjs follows it, for a look at where it is.)
    const out = [];
    for (let c = start, d = 0; d < 30; d++) {
      const r = retainers[c].find(([n]) => !out.includes(n));
      if (!r) break;
      out.push(r[0]);
      c = r[0];
    }
    console.log(out.map((n) => `${type(n)}:${name(n)}`).join(" < "));
  }
  return "(no named owner within 24 steps: --trace unowned)";
}

const byOwner = new Map();
let total = 0;
for (let i = 0; i < count; i++) {
  if (name(i) !== "system / JSArrayBufferData" && !(type(i) === "native" && /ArrayBuffer|BackingStore/.test(name(i)))) continue;
  const size = nodes[i * NF + nS];
  if (size === 0) continue;
  total += size;
  const k = owner(i);
  const x = byOwner.get(k) ?? { bytes: 0, n: 0 };
  x.bytes += size;
  x.n++;
  byOwner.set(k, x);
}
console.log(`ArrayBuffer backing stores: ${(total / 1048576).toFixed(1)} MB`);
for (const [k, v] of [...byOwner].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, TOP)) console.log(`${(v.bytes / 1048576).toFixed(1).padStart(7)} MB ${String(v.n).padStart(6)}  ${k}`);

// --freed "var geometryCache,var carving,PropsView.group": what each would free alone if it let go (and all of them
// together): ArrayBuffer bytes reachable from the roots only through those edges.
const FREED = opt("freed", null);
if (FREED) {
  const isStore = (i) => name(i) === "system / JSArrayBufferData" || (type(i) === "native" && /ArrayBuffer|BackingStore/.test(name(i)));
  const cut = (labels) => (from, e) => {
    const en = edgeName(e);
    const nm = name(from);
    for (const l of labels) {
      if (l.startsWith("var ") ? nm.startsWith("system / Context") && en === l.slice(4) : `${nm}.${en}` === l) return true;
    }
    return false;
  };
  const reachableBytes = (blocked) => {
    const seen = new Uint8Array(count);
    const stack = [0];
    seen[0] = 1;
    let bytes = 0;
    while (stack.length) {
      const i = stack.pop();
      if (isStore(i)) bytes += nodes[i * NF + nS];
      for (let e = firstEdge[i]; e < firstEdge[i + 1]; e += EF) {
        const t = edgeTypes[edges[e + eT]];
        if (t === "weak" || t === "shortcut") continue;
        const to = edges[e + eTo] / NF;
        if (seen[to] || (blocked && blocked(i, e))) continue;
        seen[to] = 1;
        stack.push(to);
      }
    }
    return bytes;
  };
  const all = reachableBytes(null);
  // Groups: "a+b" lets go of both at once (caches that share their arrays free nothing alone).
  const labels = FREED.split(",").map((s) => s.trim());
  console.log(`\nReachable ArrayBuffers: ${(all / 1048576).toFixed(1)} MB. Freed if it let go:`);
  for (const l of labels) console.log(`${((all - reachableBytes(cut(l.split("+")))) / 1048576).toFixed(1).padStart(7)} MB  ${l}`);
  console.log(`${((all - reachableBytes(cut(labels.flatMap((l) => l.split("+"))))) / 1048576).toFixed(1).padStart(7)} MB  all of them`);
}
