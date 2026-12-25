import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { AmbientEye } from "../render/ambient";
import { createSnapshot } from "../sim";
import { Game } from "./game";

/** What `Game.trainsChanged` (private, reached for the test: a Game needs a GPU) reads and writes, over two standing cars. */
function watch() {
  const camera = new PerspectiveCamera(30, 0.5, 10, 20000);
  camera.position.set(0, 1000, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const ambientEye = new AmbientEye();
  ambientEye.set(camera, 844);
  const snapshot = createSnapshot(4);
  snapshot.count = 2;
  // Car 1 in view, car 2 five metres off, out of view and out of the sun's shadow box.
  [0, 5000].forEach((x, i) => {
    snapshot.ids[i] = i + 1;
    snapshot.trainIds[i] = i + 1;
    snapshot.transforms.set([x, 0, 0, 0, 0, 0], i * 6);
  });
  const game = Object.assign(Object.create(Game.prototype) as object, {
    snapshot,
    ambientEye,
    stage: { shadowFit: { x: 0, z: 0, radius: 800 } },
    renderer: { getPixelRatio: () => 2 },
    lastTrains: new Float32Array(0),
    lastTrainCount: -1,
    drawnTrains: new Float32Array(0),
    drawnTrainCount: -1,
  }) as unknown as { trainsChanged(): boolean; trainsDrawn(): void; trainsShown: boolean };
  game.trainsChanged();
  game.trainsDrawn();
  return { game, snapshot };
}

describe("trains changing, and the frames they ask for", () => {
  for (const what of ["levers", "derailed"] as const) {
    it(`${what}: a car changing out of view asks for no frame (but counts as changed); one in view does`, () => {
      const { game, snapshot } = watch();
      expect(game.trainsChanged()).toBe(false);
      snapshot[what][1] = 1;
      expect(game.trainsChanged()).toBe(true);
      expect(game.trainsShown).toBe(false);
      snapshot[what][0] = 1;
      expect(game.trainsChanged()).toBe(true);
      expect(game.trainsShown).toBe(true);
    });
  }

  it("a car taken off or put on asks for a frame, wherever it is", () => {
    const { game, snapshot } = watch();
    snapshot.count = 1;
    game.trainsChanged();
    expect(game.trainsShown).toBe(true);
    snapshot.count = 2;
    game.trainsChanged();
    expect(game.trainsShown).toBe(true);
  });
});
