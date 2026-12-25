// Just enough of source maps for e2e coverage (lib/coverage-record.mjs, lib/coverage-pick.mjs): decode a map's
// mappings, and for each line of the original file the offset in the generated code where that line's code starts.

const B64 = new Map([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].map((c, i) => [c, i]));

/** A map's `mappings` → segments [genLine, genCol, srcIndex, srcLine, srcCol] (0-based), those that name a source. */
export function decodeMappings(mappings) {
  const out = [];
  let [srcIndex, srcLine, srcCol] = [0, 0, 0];
  const lines = mappings.split(";");
  for (let genLine = 0; genLine < lines.length; genLine++) {
    let genCol = 0;
    for (const seg of lines[genLine].split(",")) {
      if (!seg) continue;
      const v = [];
      let value = 0;
      let shift = 0;
      for (const ch of seg) {
        const d = B64.get(ch);
        if (d === undefined) throw new Error(`sourcemap: bad mapping character ${ch}`);
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          v.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      genCol += v[0];
      if (v.length < 4) continue;
      srcIndex += v[1];
      srcLine += v[2];
      srcCol += v[3];
      out.push([genLine, genCol, srcIndex, srcLine, srcCol]);
    }
  }
  return out;
}

/** The offset of each line's first character (0-based lines). */
export function lineStarts(text) {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) out.push(i + 1);
  return out;
}

/** The column of a line's first non-blank character, or -1 for a blank line. */
export function firstCode(line) {
  const m = /\S/.exec(line);
  return m ? m.index : -1;
}

/**
 * For each line of the original (1-based: index 0 unused), the generated offset where its code starts: the segment on
 * that original line at or after its first non-blank column (the nearest), or -1 when nothing on the line was mapped
 * (a blank line, a comment, a type).
 */
export function originalLineOffsets(map, generated, original) {
  const segs = decodeMappings(map.mappings);
  const genStarts = lineStarts(generated);
  const origLines = original.split("\n");
  const out = new Int32Array(origLines.length + 1).fill(-1);
  const bestCol = new Int32Array(origLines.length + 1).fill(-1);
  for (const [gl, gc, si, sl, sc] of segs) {
    if (si !== 0) continue;
    const L = sl + 1;
    if (L >= out.length) continue;
    const first = firstCode(origLines[sl]);
    if (sc < first) continue;
    if (bestCol[L] === -1 || sc < bestCol[L]) {
      bestCol[L] = sc;
      out[L] = genStarts[gl] + gc;
    }
  }
  return out;
}

/** The inline map at the end of a generated module (`//# sourceMappingURL=data:…;base64,…`), or null. */
export function inlineMap(generated) {
  const m = /\/\/[#@] sourceMappingURL=data:application\/json[^,]*;base64,([A-Za-z0-9+/=]+)\s*$/.exec(generated);
  if (!m) return null;
  try {
    return JSON.parse(Buffer.from(m[1], "base64").toString("utf8"));
  } catch {
    return null;
  }
}

/** "1-4,7,9-12" ⇄ a sorted list of line numbers. */
export function packLines(lines) {
  const s = [...lines].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i]}` : `${s[i]}-${s[j]}`);
    i = j + 1;
  }
  return out.join(",");
}
export function unpackLines(packed) {
  const out = new Set();
  for (const part of (packed ?? "").split(",")) {
    if (!part) continue;
    const [a, b] = part.split("-").map(Number);
    for (let k = a; k <= (b ?? a); k++) out.add(k);
  }
  return out;
}
