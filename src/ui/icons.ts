import { CAR_SPECS, type CarKind } from "../sim";
import { createSample, isBridge, getPieceDef, GROOVE_SPACING, pathLength, samplePath, TRACK_WIDTH, type PieceTypeId } from "../track";

/** Top-down SVG of a piece, generated from its path data. */
export function pieceIcon(type: PieceTypeId): string {
  const def = getPieceDef(type, false);
  const s = createSample();
  const lines: { x: number; z: number }[][] = def.paths.map((p) => {
    const len = pathLength(p.geom);
    const n = p.geom.kind === "line" ? 1 : 16;
    const pts: { x: number; z: number }[] = [];
    for (let i = 0; i <= n; i++) {
      samplePath(p.geom, (len * i) / n, s);
      pts.push({ x: s.x, z: s.z });
    }
    return pts;
  });
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const all = lines.flat();
  if (all.length === 0) all.push({ x: 0, z: 0 });
  for (const p of all) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  const pad = TRACK_WIDTH / 2 + 6;
  const w = maxX - minX + pad * 2;
  const h = maxZ - minZ + pad * 2;
  const size = Math.max(w, h);
  const ox = minX - pad - (size - w) / 2;
  const oz = minZ - pad - (size - h) / 2;
  const d = (pts: { x: number; z: number }[], offset = 0) =>
    pts
      .map((p, i) => {
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const hx = next.x - prev.x;
        const hz = next.z - prev.z;
        const l = Math.hypot(hx, hz) || 1;
        const x = p.x - (hz / l) * offset;
        const z = p.z + (hx / l) * offset;
        // SVG y grows downward; flip z so left turns read as left turns from above.
        return `${i ? "L" : "M"}${(x - ox).toFixed(1)} ${(size - (z - oz)).toFixed(1)}`;
      })
      .join(" ");

  let body = "";
  if (type === "riser") {
    body = `<rect x="${size / 2 - 23}" y="${size / 2 - 23}" width="46" height="46" rx="6" fill="#e3bf8c" stroke="#a07447" stroke-width="3"/>`;
  } else {
    for (const pts of lines) body += `<path d="${d(pts)}" stroke="#a07447" stroke-width="${TRACK_WIDTH + 4}" fill="none" stroke-linecap="butt"/>`;
    for (const pts of lines) body += `<path d="${d(pts)}" stroke="#e8c896" stroke-width="${TRACK_WIDTH - 2}" fill="none" stroke-linecap="butt"/>`;
    for (const pts of lines)
      for (const g of [-GROOVE_SPACING / 2, GROOVE_SPACING / 2]) body += `<path d="${d(pts, g)}" stroke="#a5784b" stroke-width="5" fill="none"/>`;
    if (def.paths.some((p) => p.to === null)) {
      const end = lines[0][lines[0].length - 1];
      body += `<rect x="${end.x - ox + 10}" y="${size - (end.z - oz) - 22}" width="16" height="44" rx="4" fill="${type === "buffer-turnback" ? "#e6b52c" : "#c8442f"}"/>`;
      if (type === "buffer-turnback") body += `<path d="M${end.x - ox + 18} ${size - (end.z - oz) - 22} l14 6 -14 6z" fill="#c8442f"/>`;
    }
    if (def.paths[0]?.geom.rise) body += `<text x="${size / 2}" y="${size - 8}" font-size="${size / 6}" text-anchor="middle" fill="#7a5532" font-family="system-ui" font-weight="700">▲</text>`;
    if (isBridge(type)) body += `<text x="${size / 2}" y="${size - 8}" font-size="${size / 7}" text-anchor="middle" fill="#7a5532" font-family="system-ui" font-weight="700">⌒</text>`;
  }
  return `<svg viewBox="0 0 ${size.toFixed(1)} ${size.toFixed(1)}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}

/** Fallback SVG for the tray's Signal (pair) and One-way signal tiles until their 3D thumbnail renders. */
export function signalIcon(oneWay = false): string {
  const backArrow = oneWay ? "" : `<path d="M22 44 L10 38 L22 32 Z" fill="#2fd85e"/>`;
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><rect x="29" y="34" width="6" height="22" rx="2" fill="#e8d8be" stroke="#a07447" stroke-width="1.5"/><rect x="23" y="52" width="18" height="6" rx="3" fill="#e3bf8c" stroke="#a07447" stroke-width="1.5"/><rect x="22" y="8" width="20" height="30" rx="8" fill="#2e2a27"/><circle cx="32" cy="18" r="5" fill="#ff3a24"/><circle cx="32" cy="30" r="5" fill="#2fd85e"/><path d="M42 32 L54 38 L42 44 Z" fill="#2fd85e"/>${backArrow}</svg>`;
}

const CAR_COLORS: Record<CarKind, [string, string]> = {
  engine: ["#2d6b3f", "#c8442f"],
  hopper: ["#e6b52c", "#2f6db5"],
  passenger: ["#2f6db5", "#f0ebe0"],
  caboose: ["#c8442f", "#f0ebe0"],
  timber: ["#e3bf8c", "#c8442f"],
  van: ["#7a4a2a", "#f0ebe0"],
  cleaner: ["#e6b52c", "#2a2a2a"],
  tanker: ["#f6f3ec", "#2f6db5"],
  reefer: ["#f6f3ec", "#2f6db5"],
  carrier: ["#e6b52c", "#c8442f"],
  oiltank: ["#2a2b2e", "#e6b52c"],
  crane: ["#c8442f", "#e6b52c"],
  mailvan: ["#c8442f", "#2a2a2a"],
  sortvan: ["#2d6b3f", "#2a2a2a"],
  cage: ["#c8442f", "#e6b52c"],
};

/** Side-view SVG of a car or a short train. */
export function trainIcon(kinds: readonly CarKind[]): string {
  let x = 4;
  let body = "";
  for (const k of kinds) {
    const L = CAR_SPECS[k].length * 0.9;
    const [main, trim] = CAR_COLORS[k];
    body += `<rect x="${x}" y="46" width="${L}" height="8" rx="2" fill="#e3bf8c"/>`;
    if (k === "engine") {
      body += `<rect x="${x + L * 0.38}" y="26" width="${L * 0.55}" height="20" rx="9" fill="${main}"/>`;
      body += `<rect x="${x + 4}" y="14" width="${L * 0.34}" height="32" rx="3" fill="${main}"/>`;
      body += `<rect x="${x}" y="11" width="${L * 0.42}" height="5" rx="2" fill="${trim}"/>`;
      body += `<rect x="${x + L * 0.7}" y="12" width="8" height="15" rx="2" fill="#222"/>`;
    } else if (k === "timber") {
      // Flat deck with four red stakes.
      body += `<rect x="${x + 2}" y="40" width="${L - 4}" height="6" rx="2" fill="${main}"/>`;
      for (const sx of [x + 6, x + 16, x + L - 20, x + L - 10]) body += `<rect x="${sx}" y="26" width="4" height="15" rx="1.5" fill="${trim}"/>`;
    } else if (k === "reefer") {
      // A white van with a blue roof and stripe, a snowflake on its side.
      body += `<rect x="${x + 4}" y="22" width="${L - 8}" height="24" rx="3" fill="${main}" stroke="#c9c2b4" stroke-width="1.5"/>`;
      body += `<rect x="${x + 2}" y="18" width="${L - 4}" height="5" rx="2" fill="${trim}"/>`;
      body += `<rect x="${x + 6}" y="27" width="${L - 12}" height="3" fill="${trim}"/>`;
      for (const a of [0, 60, 120]) body += `<rect x="${x + L / 2 - 6}" y="36" width="12" height="2.4" rx="1" fill="#7fb7e0" transform="rotate(${a} ${x + L / 2} 37.2)"/>`;
    } else if (k === "mailvan") {
      // A red van with a black roof, a yellow letter slot and a white letter on its side.
      body += `<rect x="${x + 4}" y="22" width="${L - 8}" height="24" rx="3" fill="${main}"/>`;
      body += `<rect x="${x + 1}" y="18" width="${L - 2}" height="5" rx="2" fill="${trim}"/>`;
      body += `<rect x="${x + 10}" y="28" width="14" height="4" rx="1" fill="#e6b52c"/>`;
      body += `<rect x="${x + L / 2}" y="29" width="18" height="12" rx="1.5" fill="#f6f3ec"/>`;
      body += `<path d="M${x + L / 2} 29 L${x + L / 2 + 9} 36 L${x + L / 2 + 18} 29" fill="none" stroke="#c8442f" stroke-width="1.6"/>`;
    } else if (k === "sortvan") {
      // A green van with a black roof, a row of lit windows, and a mail bag hung on its arm.
      body += `<rect x="${x + 4}" y="22" width="${L - 8}" height="24" rx="3" fill="${main}"/>`;
      body += `<rect x="${x + 1}" y="18" width="${L - 2}" height="5" rx="2" fill="${trim}"/>`;
      for (let i = 0; i < 3; i++) body += `<rect x="${x + 9 + i * 11}" y="27" width="8" height="7" rx="1" fill="#f3d27a"/>`;
      body += `<rect x="${x + L - 18}" y="26" width="3" height="14" fill="#e6b52c"/>`;
      body += `<rect x="${x + L - 22}" y="30" width="10" height="10" rx="3" fill="#e9e1cf"/>`;
    } else if (k === "carrier") {
      // A yellow two-deck frame, a little red car on each deck.
      body += `<rect x="${x + 2}" y="40" width="${L - 4}" height="6" rx="2" fill="${main}"/>`;
      body += `<rect x="${x + 2}" y="22" width="${L - 4}" height="4" rx="1.5" fill="${main}"/>`;
      for (const sx of [x + 4, x + L / 2 - 2, x + L - 8]) body += `<rect x="${sx}" y="22" width="4" height="20" rx="1.5" fill="${main}"/>`;
      for (const [cx, cy] of [[x + L * 0.28, 31], [x + L * 0.62, 31], [x + L * 0.45, 13]]) {
        body += `<rect x="${cx - 9}" y="${cy + 2}" width="18" height="6" rx="2.5" fill="${trim}"/>`;
        body += `<rect x="${cx - 5}" y="${cy - 2}" width="10" height="5" rx="2" fill="${trim}"/>`;
        body += `<rect x="${cx - 3.5}" y="${cy - 1}" width="7" height="3" rx="1" fill="#bfe0f2"/>`;
      }
    } else if (k === "oiltank") {
      // A black barrel with a yellow band, a dome and an orange hazard diamond.
      body += `<rect x="${x + 4}" y="24" width="${L - 8}" height="22" rx="11" fill="${main}"/>`;
      body += `<rect x="${x + L / 2 - 4}" y="24" width="8" height="22" fill="${trim}"/>`;
      body += `<rect x="${x + L * 0.28 - 4}" y="18" width="10" height="7" rx="2" fill="${trim}"/>`;
      body += `<rect x="${x + L * 0.72 - 4}" y="31" width="8" height="8" fill="#e07a2e" transform="rotate(45 ${x + L * 0.72} 35)"/>`;
    } else if (k === "crane") {
      // A red deck, a yellow cab and a jib reaching up and forward, a hook on its rope.
      body += `<rect x="${x + 2}" y="38" width="${L - 4}" height="8" rx="2" fill="${main}"/>`;
      body += `<rect x="${x + 8}" y="22" width="${L * 0.32}" height="17" rx="3" fill="${trim}"/>`;
      body += `<rect x="${x + 12}" y="26" width="${L * 0.12}" height="6" rx="1" fill="#a9cfe6"/>`;
      body += `<rect x="${x + L * 0.3}" y="20" width="${L * 0.62}" height="5" rx="2" fill="${trim}" transform="rotate(-28 ${x + L * 0.3} 24)"/>`;
      body += `<rect x="${x + L * 0.82}" y="2" width="1.6" height="18" fill="#2a2b2e"/>`;
      body += `<rect x="${x + L * 0.82 - 3}" y="19" width="7.6" height="5" rx="1.5" fill="${main}"/>`;
    } else if (k === "cage") {
      // A red wagon, yellow bars, a lion's mane behind them.
      body += `<rect x="${x + 2}" y="18" width="${L - 4}" height="5" rx="2" fill="${main}"/>`;
      body += `<rect x="${x + 2}" y="42" width="${L - 4}" height="5" rx="2" fill="${main}"/>`;
      body += `<circle cx="${x + L / 2}" cy="32" r="7" fill="#e07a2e"/><circle cx="${x + L / 2}" cy="32" r="4" fill="#e6b52c"/>`;
      for (let i = 0; i < 6; i++) body += `<rect x="${x + 5 + (i * (L - 12)) / 5}" y="22" width="2.4" height="21" rx="1" fill="${trim}"/>`;
    } else if (k === "tanker") {
      // A white barrel with two blue bands and a dome.
      body += `<rect x="${x + 4}" y="24" width="${L - 8}" height="22" rx="11" fill="${main}" stroke="#c9c2b4" stroke-width="1.5"/>`;
      for (const bx of [x + L * 0.3, x + L * 0.7]) body += `<rect x="${bx - 2}" y="24" width="4" height="22" fill="${trim}"/>`;
      body += `<rect x="${x + L / 2 - 5}" y="18" width="10" height="7" rx="2" fill="${trim}"/>`;
    } else {
      body += `<rect x="${x + 4}" y="${k === "hopper" ? 28 : 22}" width="${L - 8}" height="${k === "hopper" ? 18 : 24}" rx="3" fill="${main}"/>`;
      if (k === "hopper") body += `<ellipse cx="${x + L / 2}" cy="28" rx="${L / 2 - 8}" ry="5" fill="#222"/>`;
      else body += `<rect x="${x + 1}" y="18" width="${L - 2}" height="5" rx="2" fill="${trim}"/>`;
    }
    for (const wx of [x + L * 0.22, x + L * 0.78]) body += `<circle cx="${wx}" cy="56" r="6" fill="#b8432f"/>`;
    x += L + 4;
  }
  return `<svg viewBox="0 0 ${x + 4} 66" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}

const UI_PATHS = {
  fold: `<path d="m6 9.5 6 6 6-6"/>`,
  undo: `<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9.5a5 5 0 0 1 0 10H11"/>`,
  redo: `<path d="m15 7 4.5 4.5L15 16"/><path d="M19 11.5H9.5a5 5 0 0 0 0 10H13"/>`,
  pause: `<rect x="6.5" y="5" width="3.6" height="14" rx="1.4" fill="currentColor" stroke="none"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.4" fill="currentColor" stroke="none"/>`,
  play: `<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5a.8.8 0 0 0-1.2.7Z" fill="currentColor" stroke="none"/>`,
  sound: `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke-linejoin="round"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/>`,
  mute: `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke-linejoin="round"/><path d="m16 9.5 5 5"/><path d="m21 9.5-5 5"/>`,
  // Fullscreen: four corners out; leaving it: four corners in.
  fullscreen: `<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9"/><path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9"/><path d="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15"/><path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>`,
  "exit-fullscreen": `<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4"/><path d="M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4"/><path d="M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20"/><path d="M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/>`,
  menu: `<path d="M5 7h14"/><path d="M5 12h14"/><path d="M5 17h14"/>`,
  // A tree with arrows out to the sides (the Land tab's Move tool).
  move: `<path d="M12 4.5 7.5 12h9z" fill="#5aa35a" stroke="none"/><path d="M12 4.5 7.5 12h9zM12 12v4.5"/><path d="M3 18.5h18M5.5 16 3 18.5 5.5 21M18.5 16l2.5 2.5-2.5 2.5"/>`,
  // A grass block with an arrow up or down (the Land tab's tools).
  raise: `<path d="M4 14h16v6H4z" fill="#e2bd85" stroke="none"/><path d="M4 12.5h16v2H4z" fill="#5aa35a" stroke="none"/><path d="M4 12.5h16v7.5H4z"/><path d="M12 9.5V2.5M8.5 6 12 2.5 15.5 6"/>`,
  lower: `<path d="M4 14h16v6H4z" fill="#e2bd85" stroke="none"/><path d="M4 12.5h16v2H4z" fill="#5aa35a" stroke="none"/><path d="M4 12.5h16v7.5H4z"/><path d="M12 2.5v7M8.5 6 12 9.5 15.5 6"/>`,
  // Research: an open book (the research pill's 📘). (A blueprint sheet before, which read as an "A" in a box.)
  blueprint: `<path d="M12 6.8C10 5.2 7 4.6 3.5 5v13.2c3.5-.4 6.5.2 8.5 1.8 2-1.6 5-2.2 8.5-1.8V5C17 4.6 14 5.2 12 6.8z"/><path d="M12 6.8V20"/><path d="M6 8.6c1.4 0 2.7.3 3.7.8M6 11.6c1.4 0 2.7.3 3.7.8M14.3 9.4c1-.5 2.3-.8 3.7-.8M14.3 12.4c1-.5 2.3-.8 3.7-.8"/>`,
  // A folded paper map with a pin.
  map: `<path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13"/>`,
  land: `<path d="M3.5 8.5h7v7h-7z" fill="currentColor" stroke="none" opacity="0.35"/><path d="M3.5 8.5h7v7h-7zM10.5 8.5h7"/><path d="M17.5 8.5v4"/><path d="M14 18h7M17.5 14.5v7"/>`,
  // "What this means": an i in a ring. (Drawn, not the ⓘ character: none of the game's fonts has it, and a Mac's
  // fallback drew a CJK glyph in its place.)
  info: `<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r="1.35" fill="currentColor" stroke="none"/>`,
} as const;

export type UiIcon = keyof typeof UI_PATHS;

/** A small line icon for the top bar, drawn in the current text colour. */
export function uiIcon(name: UiIcon): string {
  return `<svg class="ui-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_PATHS[name]}</svg>`;
}
