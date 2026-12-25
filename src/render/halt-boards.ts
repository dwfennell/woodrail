import { BufferAttribute, BufferGeometry, Group, Mesh, type MeshStandardMaterial } from "three";
import { kitOf, METRO_DEPTH, METRO_KIOSK, type Layout, type PieceTypeId } from "../track";
import type { NamePlates } from "./name-plates";

/** Where a halt's name board stands in its piece's frame (mm: t along, l across, `up` from the track's level). */
interface BoardAt {
  t: number;
  l: number;
  up?: number;
}

/** On the platform toward the piece's start end: past its lamp (near the end), short of the shelters and buildings at the middle. */
const BOARD_AT: Partial<Record<PieceTypeId, BoardAt>> = {
  "kit-platform-furnished": { t: 56, l: 34 },
  "kit-country-halt": { t: 56, l: 35 },
  "kit-mountain-station": { t: 56, l: 33 },
  "kit-lookout": { t: 56, l: 33 },
  "kit-observatory": { t: 56, l: 33 },
  "kit-harbour-station": { t: 56, l: 31 },
  "kit-two-platform-station": { t: 26, l: -30 },
  "kit-grand-terminus": { t: 30, l: 36 },
  "kit-grand-central-1": { t: 30, l: 36 },
  "kit-grand-central-2": { t: 30, l: 36 },
  "kit-grand-central-3": { t: 30, l: 36 },
  // Beside the entrance kiosk, up on the felt (the platform's down in the tunnel).
  "kit-metro-stop": { t: METRO_KIOSK.t + 30, l: METRO_KIOSK.l, up: METRO_DEPTH },
};
/** A found secret's halt: its platform is on the −l side. */
const SECRET_AT: BoardAt = { t: 56, l: -33 };

/** The board's width and height (the atlas slot's shape, 4:1), how high its bottom stands, and its posts' thickness. */
const W = 34;
const H = W / 4;
const LIFT = 17;
const POST = 2;

/** What the boards are built from: each halt's name, piece and pose (a change to any rebuilds them). */
type Board = { id: number; name: string; type: PieceTypeId; x: number; z: number; heading: number; y: number };

/**
 * Halts' name boards (Game mode's extra stops: "Rookhurst West" on a board on two posts at the platform's end). Each
 * name is a slot on the engines' name-plate atlas (`NamePlates`: no new material or shader), and all the boards on a
 * page are one merged mesh, so they cost one draw call (a page holds 16 names) and cast no shadow. Built again only when
 * a halt is added, moved, taken up or renamed (`sync`, from the game's track changes and a halt's renaming), never per
 * frame.
 */
export class HaltBoards {
  readonly group = new Group();
  /** A halt's name by its piece (null: not a named halt). Set by the game. */
  nameOf: ((pieceId: number) => string | null) | null = null;
  private key = "";
  private readonly keys = new Set<string>();
  private meshes: Mesh[] = [];

  constructor(private readonly plates: NamePlates) {
    this.group.name = "halt-boards";
  }

  /** Bring the boards up to date with the layout and the halts' names; true if they changed. */
  sync(layout: Layout, hidden: (id: number) => boolean = () => false): boolean {
    const boards: Board[] = [];
    let key = "";
    if (this.nameOf)
      for (const id of layout.pieceIds()) {
        const p = layout.getPiece(id)!;
        if (!kitOf(p.type) || layout.isLifted(id) || hidden(id)) continue;
        const name = this.nameOf(id);
        if (!name) continue;
        boards.push({ id, name, type: p.type, x: p.pose.x, z: p.pose.z, heading: p.pose.heading, y: p.y });
        key += `${id}:${name}:${p.type}:${p.pose.x}:${p.pose.z}:${p.pose.heading}:${p.y};`;
      }
    if (key === this.key) return false;
    this.key = key;
    this.build(boards);
    return true;
  }

  /** How many boards are drawn (tests and the e2e read it). */
  get count(): number {
    return this.drawn;
  }
  private drawn = 0;

  private build(boards: readonly Board[]): void {
    this.clear();
    // Slots: kept for the halts still here, freed for those gone.
    const now = new Set(boards.map((b) => `halt:${b.id}`));
    for (const k of this.keys) if (!now.has(k)) this.plates.release(k);
    this.keys.clear();
    const byMaterial = new Map<MeshStandardMaterial, { pos: number[]; normal: number[]; uv: number[]; index: number[] }>();
    let drawn = 0;
    for (const b of boards) {
      const k = `halt:${b.id}`;
      const slot = this.plates.slot(k, b.name);
      if (!slot) continue;
      this.keys.add(k);
      let buf = byMaterial.get(slot.material);
      if (!buf) byMaterial.set(slot.material, (buf = { pos: [], normal: [], uv: [], index: [] }));
      addBoard(buf, b, slot.uv, slot.rim);
      drawn++;
    }
    this.drawn = drawn;
    for (const [material, buf] of byMaterial) {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(buf.pos), 3));
      g.setAttribute("normal", new BufferAttribute(new Float32Array(buf.normal), 3));
      g.setAttribute("uv", new BufferAttribute(new Float32Array(buf.uv), 2));
      g.setIndex(buf.index);
      g.computeBoundingSphere();
      const mesh = new Mesh(g, material);
      mesh.name = "halt-boards";
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  private clear(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
      this.group.remove(m);
    }
    this.meshes = [];
  }

  dispose(): void {
    this.clear();
    for (const k of this.keys) this.plates.release(k);
    this.keys.clear();
  }
}

/**
 * One board, in world space: its two faces (each reading left to right from its side) and two posts (four sides each,
 * painted with the plaque's brown rim), at the halt's `BOARD_AT` spot in its piece's frame.
 */
function addBoard(buf: { pos: number[]; normal: number[]; uv: number[]; index: number[] }, b: Board, uv: { u0: number; u1: number; v0: number; v1: number }, rim: { u: number; v: number }): void {
  const at = BOARD_AT[b.type] ?? SECRET_AT;
  const c = Math.cos(b.heading);
  const s = Math.sin(b.heading);
  // The piece's frame (t along, l across, y up) to the world's.
  const put = (t: number, l: number, y: number, nt: number, nl: number) => {
    buf.pos.push(b.x + c * t - s * l, b.y + (at.up ?? 0) + y, b.z + s * t + c * l);
    buf.normal.push(c * nt - s * nl, 0, s * nt + c * nl);
  };
  const quad = (corners: [number, number, number][], nt: number, nl: number, uvs: number[]) => {
    const base = buf.pos.length / 3;
    for (const [t, l, y] of corners) put(t, l, y, nt, nl);
    buf.uv.push(...uvs);
    buf.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const t0 = at.t - W / 2;
  const t1 = at.t + W / 2;
  const y0 = LIFT;
  const y1 = LIFT + H;
  const e = POST / 2 + 0.05;
  // The face on the +l side, read from there (t to its right), and the face on the −l side (t to its left).
  quad([[t0, at.l + e, y0], [t1, at.l + e, y0], [t1, at.l + e, y1], [t0, at.l + e, y1]], 0, 1, [uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1]);
  quad([[t1, at.l - e, y0], [t0, at.l - e, y0], [t0, at.l - e, y1], [t1, at.l - e, y1]], 0, -1, [uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1]);
  // The posts, from the ground to the board's top, at its ends.
  const r = [rim.u, rim.v, rim.u, rim.v, rim.u, rim.v, rim.u, rim.v];
  for (const pt of [t0 + POST, t1 - POST]) {
    const a = pt - POST / 2;
    const z = pt + POST / 2;
    const n = at.l - POST / 2;
    const f = at.l + POST / 2;
    quad([[a, f, 0], [z, f, 0], [z, f, y1], [a, f, y1]], 0, 1, r);
    quad([[z, n, 0], [a, n, 0], [a, n, y1], [z, n, y1]], 0, -1, r);
    quad([[z, f, 0], [z, n, 0], [z, n, y1], [z, f, y1]], 1, 0, r);
    quad([[a, n, 0], [a, f, 0], [a, f, y1], [a, n, y1]], -1, 0, r);
  }
}
