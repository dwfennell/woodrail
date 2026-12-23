import {
  buildStressLayout,
  createRouteStep,
  createSample,
  createWorldConnector,
  findSnap,
  getPieceDef,
  pathLength,
  routeFrom,
  samplePath,
} from "../src/track";
import { checkPlacement, checkSupport, generateLandscape, looseHeight } from "../src/landscape";
import { Sim } from "../src/sim";
import { Economy } from "../src/economy";
import { trackBlock } from "../src/game/track-rules";
import { loadBugMap } from "../src/play/bugmap";
import { loadSaveSchemas } from "../src/persist/schemas";
import { loadCarver } from "../src/render/carver";
import { findLowCrossing, findOverlap, type PieceTypeId } from "../src/track";
import warehouseMap from "../tools/perf/maps/warehouse.txt?raw";
import { runGroup } from "./run";

const land = generateLandscape(11);

for (const ovals of [30, 200]) {
  const pieces = ovals * 11;
  const { layout, looseSockets } = buildStressLayout(ovals);
  const w = createWorldConnector();
  const targets = looseSockets.map((ref) => {
    layout.worldConnector(ref, w);
    return { x: w.x - 160, z: w.z + 6 }; // a straight-144 dropped here snaps its peg onto the socket
  });
  const step = createRouteStep();
  let i = 0;

  await runGroup(`track @ ${pieces} pieces`, {
    "findSnap (drag frame)": () => {
      const t = targets[i++ % targets.length];
      findSnap(layout, "straight-144", false, { x: t.x, z: t.z, heading: 0.05 }, 0);
    },
    "addPiece + removePiece": () => {
      const t = targets[i++ % targets.length];
      const id = layout.addPiece("straight-144", { x: t.x + 16, z: t.z - 6, heading: 0 });
      layout.removePiece(id);
    },
    routeFrom: () => {
      routeFrom(layout, 1 + (i++ % pieces), 1, step);
    },
    "looseHeight + checkSupport (drag frame)": () => {
      const t = targets[i++ % targets.length];
      const pose = { x: t.x, z: t.z, heading: 0.05 };
      checkSupport(land, layout, "straight-144", false, pose, looseHeight(land, layout, "straight-144", false, pose, -1), -1);
    },
  });
}

// Placement checks as a tray drag's pointer move makes them, on the perf suite's warehouse map (a player's late map,
// 696 pieces): a piece held near track already laid (each target a laid piece's spot, moved and turned a little), so
// the broad phase finds neighbours and the narrow phase runs, as it does where a player drops a piece.
{
  await Promise.all([loadSaveSchemas(), loadCarver()]);
  const { world } = await loadBugMap(warehouseMap);
  const { layout, landscape: land } = world;
  const rules = { land, layout, props: world.props, footprint: () => undefined };
  const laid = [...layout.pieceIds()].map((id) => layout.getPiece(id)!);
  const types: PieceTypeId[] = ["straight-144", "curve-large", "switch", "straight-216"];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const holds = Array.from({ length: 512 }, (_, n) => {
    const at = laid[Math.floor(rnd() * laid.length)];
    return { type: types[n % types.length], pose: { x: at.pose.x + (rnd() - 0.5) * 200, z: at.pose.z + (rnd() - 0.5) * 200, heading: rnd() * 2 * Math.PI }, y: at.y };
  });
  let h = 0;
  await runGroup(`placement @ warehouse, ${laid.length} pieces`, {
    "findOverlap (drag frame)": () => {
      const p = holds[h++ % holds.length];
      findOverlap(layout, p.type, false, p.pose, p.y, -1);
    },
    "findLowCrossing (drag frame)": () => {
      const p = holds[h++ % holds.length];
      findLowCrossing(layout, p.type, false, p.pose, p.y, -1);
    },
    "trackBlock (drag frame)": () => {
      const p = holds[h++ % holds.length];
      trackBlock(rules, p.type, false, p.pose, p.y, -1);
    },
  });
}

const geom = getPieceDef("curve-large", false).paths[0].geom;
const len = pathLength(geom);
const out = createSample();
let s = 0;
await runGroup("path sampling", {
  "samplePath (arc)": () => {
    s = (s + 1.7) % len;
    samplePath(geom, s, out);
  },
});

const stationPose = land.towns[0].station;
let k = 0;
await runGroup("landscape", {
  "checkPlacement (drag frame, curve)": () => {
    k = (k + 1) % 50;
    checkPlacement(land, "curve-large", false, { x: stationPose.x + k * 3, z: stationPose.z + 120, heading: 0.3 }, 0);
  },
});

// A full sim tick (+ economy) with 20 timber trains on the biggest stress layout, 20 of its pieces acting as depots.
{
  const { layout } = buildStressLayout(200);
  const sim = new Sim(layout);
  const ids = [...layout.pieceIds()];
  let placed = 0;
  for (let k = 0; placed < 20 && k < ids.length; k += 37) {
    const r = sim.addTrain(["engine", "timber", "timber", "timber"], { pieceId: ids[k], pathIndex: 0, reversed: false, s: 1 });
    if (r.kind !== "placed") continue;
    sim.setLever(sim.getTrain(r.trainId)!.cars[0].id, 1);
    placed++;
  }
  const plain = new Sim(layout);
  const economy = new Economy(layout, sim);
  for (let k = 0; k < 20; k++) {
    const d = economy.addDepot(k % 2 ? "forest" : "sawmill", ids[(k * 97 + 11) % ids.length]);
    d.piles[0] = 6;
  }
  await runGroup(`sim @ ${ids.length} pieces, ${placed} trains`, {
    "sim.tick + economy.tick": () => {
      sim.tick();
      economy.tick();
    },
    "empty sim.tick (baseline)": () => {
      plain.tick();
    },
  });
}
