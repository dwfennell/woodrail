// What a heap snapshot holds, split: the game's JS objects, strings, native (DOM, WebGL wrappers, typed-array owners)
// and V8's own compiled code (bytecode, machine code, feedback). Given two snapshots, also what grew between them by
// constructor, and the machine code by the function it was compiled for.
// node --max-old-space-size=8000 tools/perf/heap-split.mjs a.heapsnapshot [b.heapsnapshot]
import { readFileSync } from "node:fs";

function load(file) {
  const s = JSON.parse(readFileSync(file, "utf8"));
  const m = s.snapshot.meta;
  const nf = m.node_fields.length;
  const ef = m.edge_fields.length;
  const N = s.nodes;
  const E = s.edges;
  const str = s.strings;
  const [iType, iName, iSelf, iEc] = ["type", "name", "self_size", "edge_count"].map((f) => m.node_fields.indexOf(f));
  const [eType, eTo] = ["type", "to_node"].map((f) => m.edge_fields.indexOf(f));
  const n = N.length / nf;
  const node = (i) => ({ type: m.node_types[0][N[i * nf + iType]], name: str[N[i * nf + iName]], self: N[i * nf + iSelf] });
  const retainers = Array.from({ length: n }, () => []);
  for (let i = 0, e = 0; i < n; i++) {
    for (let k = 0; k < N[i * nf + iEc]; k++, e += ef) {
      const t = m.edge_types[0][E[e + eType]];
      if (t !== "weak") retainers[E[e + eTo] / nf].push(i);
    }
  }
  return { n, node, retainers };
}

const kindOf = (x) => (x.type === "code" ? "code" : x.type === "native" ? "native" : x.type.includes("string") ? "string" : "js");
const MB = (b) => (b / 1048576).toFixed(2);

// The function a piece of machine code was compiled for: the nearest closure among its retainers.
function fnOf(S, i) {
  const seen = new Set([i]);
  let q = [i];
  for (let d = 0; d < 4; d++) {
    const next = [];
    for (const c of q) {
      for (const r of S.retainers[c]) {
        if (seen.has(r)) continue;
        seen.add(r);
        const x = S.node(r);
        if (x.type === "closure") return x.name || "(anon)";
        next.push(r);
      }
    }
    q = next;
  }
  return "?";
}

function tally(file) {
  const S = load(file);
  const kinds = {};
  const ctors = new Map();
  const code = new Map();
  for (let i = 0; i < S.n; i++) {
    const x = S.node(i);
    const k = kindOf(x);
    kinds[k] = (kinds[k] ?? 0) + x.self;
    const key = `${x.type}:${k === "string" ? "" : x.name}`;
    ctors.set(key, (ctors.get(key) ?? 0) + x.self);
    if (x.type === "code" && x.name === "system / InstructionStream") {
      const f = fnOf(S, i);
      code.set(f, (code.get(f) ?? 0) + x.self);
    }
  }
  return { kinds, ctors, code };
}

const [a, b] = process.argv.slice(2);
const A = tally(a);
console.log(a, Object.fromEntries(Object.entries(A.kinds).map(([k, v]) => [k, MB(v)])));
if (b) {
  const B = tally(b);
  console.log(b, Object.fromEntries(Object.entries(B.kinds).map(([k, v]) => [k, MB(v)])));
  const grew = (x, y) => [...y].map(([k, v]) => [k, v - (x.get(k) ?? 0)]).sort((p, q) => q[1] - p[1]);
  console.log("-- grew most, by constructor (bytes) --");
  for (const [k, v] of grew(A.ctors, B.ctors).slice(0, 20)) console.log(v, k);
  console.log("-- machine code grew most, by function (bytes) --");
  for (const [k, v] of grew(A.code, B.code).slice(0, 20)) console.log(v, k);
}
