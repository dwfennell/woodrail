/**
 * A town drawn small for the head of its card: a row of toy blocks standing on its goods bar, more and taller ones as
 * it grows, and what it would gain next pencilled in at the end. The same town always draws the same row (from its
 * id), and a block keeps its place and paint as the town grows. Plain SVG text, built when the card is (never per
 * frame), with no ids, filters or gradients.
 */

const W = 432;
const H = 48;
const SLOTS = 12;
const SLOT = W / SLOTS;
/** Walls and roofs in the toy box's paints (DESIGN.md, Lacquer), and bare wood. */
const WALLS = ["#2563b0", "#cf3a22", "#f0d9b0", "#2f8b3f", "#e3bf8c", "#7f9aa8"] as const;
const ROOFS = ["#8f2312", "#6b4a2c", "#cf3a22", "#143f78"] as const;
const WINDOW = "#fbf1df";
const PENCIL = "rgba(60, 46, 32, 0.6)";

/** Blocks standing at `level` (0 = a hamlet): two more a level, till the row is full but for what's next. */
export const blocksAt = (level: number): number => Math.min(SLOTS - 2, 2 + 2 * Math.max(0, level));

/** A steady number in [0, 1) for a town's block and which of its features is asked for. */
function pick(townId: number, slot: number, what: number): number {
  let h = Math.imul(townId + 1, 0x9e3779b1) ^ Math.imul(slot + 1, 0x85ebca6b) ^ Math.imul(what + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return (h >>> 0) / 2 ** 32;
}
const of = <T>(list: readonly T[], n: number): T => list[Math.floor(n * list.length)];

/** One block's shape: its left, width, wall height, and a pointed roof or a flat one. */
function shape(townId: number, slot: number, level: number): { x: number; w: number; h: number; gable: boolean } {
  const storeys = 1 + Math.floor(pick(townId, slot, 0) * Math.min(3, 1 + level * 0.6));
  const w = 24 + Math.round(pick(townId, slot, 1) * 8);
  return { x: slot * SLOT + (SLOT - w) / 2, w, h: 6 + storeys * 10, gable: storeys < 3 && pick(townId, slot, 2) < 0.7 };
}

function block(townId: number, slot: number, level: number): string {
  const { x, w, h, gable } = shape(townId, slot, level);
  const top = H - h;
  const wall = of(WALLS, pick(townId, slot, 3));
  const roof = of(ROOFS, pick(townId, slot, 4));
  let s = `<rect x="${x}" y="${top}" width="${w}" height="${h}" fill="${wall}"/><rect x="${x + w - 5}" y="${top}" width="5" height="${h}" fill="#2a1a0e" opacity=".16"/>`;
  s += gable ? `<path d="M${x - 2} ${top}L${x + w / 2} ${top - 9}L${x + w + 2} ${top}z" fill="${roof}"/>` : `<rect x="${x - 1.5}" y="${top - 3}" width="${w + 3}" height="4" rx="1" fill="${roof}"/>`;
  for (let y = top + 5; y < H - 5; y += 10) s += `<path d="M${x + 5} ${y}h4v5h-4zM${x + w - 13} ${y}h4v5h-4z" fill="${WINDOW}"/>`;
  return s;
}

/** A block not built yet: its outline, dashed in pencil. */
function pencilled(townId: number, slot: number, level: number): string {
  const { x, w, h, gable } = shape(townId, slot, level);
  const top = H - h;
  const roof = gable ? `L${x + w / 2} ${top - 9}` : "";
  return `<path d="M${x} ${H}V${top}${roof}L${x + w} ${top}V${H}" fill="none" stroke="${PENCIL}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
}

const tree = (x: number): string => `<path d="M${x - 1.5} ${H}v-6h3v6z" fill="#8a5a2c"/><path d="M${x - 8} ${H - 5}L${x} ${H - 23}L${x + 8} ${H - 5}z" fill="#2f8b3f"/>`;

/** The town's row of blocks at `level`, as SVG (a picture only: the card says its level in words beside it). */
export function skylineSvg(townId: number, level: number): string {
  const n = blocksAt(level);
  let s = "";
  for (let i = 0; i < n; i++) s += block(townId, i, level);
  for (let i = n; i < n + 2; i++) s += pencilled(townId, i, level + 1);
  // (A small town has open ground past it: a few trees.)
  for (let i = n + 2; i < SLOTS; i++) if (pick(townId, i, 5) < 0.75) s += tree(i * SLOT + SLOT / 2);
  return `<svg class="town-skyline" viewBox="0 0 ${W} ${H}" aria-hidden="true">${s}</svg>`;
}
