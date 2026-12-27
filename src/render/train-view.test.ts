import { Box3, Matrix4, MeshStandardMaterial, Vector3, type Mesh, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { CAR_SPECS } from "../sim";
import { loadBlenderModels } from "./blender-models";
import type { Materials } from "./materials";
import { buildCarModel, disposeObject } from "./train-models";
import { shellMatrix, TrainView } from "./train-view";

function stableMaterials(): Materials {
  const made = new Map<string, MeshStandardMaterial>();
  const m = (key: string) => {
    let x = made.get(key);
    if (!x) made.set(key, (x = new MeshStandardMaterial()));
    return x;
  };
  const lacquer = (c: string) => {
    const x = m(`lacquer ${c}`);
    x.userData.paintColor = c;
    return x;
  };
  return new Proxy({ lacquer } as unknown as Materials, { get: (t, k) => (k in t ? t[k as keyof Materials] : m(String(k))) });
}

/** A car's selection shells, as its card's opening makes them (`TrainView.makeShells`, private: reached for the test). */
const shellsOf = (view: TrainView, root: Object3D): Mesh[] => (view as unknown as { makeShells(root: Object3D): Mesh[] }).makeShells(root);

describe("a selected car's shells", () => {
  it("stand a little proud of its parts, where the parts are: a part kept apart from a merged mesh too", () => {
    // A part of 10 000 units, its node scaling it to 100 mm and standing it 500 mm along: its shell grown by 2 mm a side.
    const place = new Matrix4().makeScale(0.01, 0.01, 0.01).setPosition(500, 20, 0);
    const m = shellMatrix(place, new Vector3(0, 0, 0), new Vector3(10000, 10000, 10000), new Vector3(0.01, 0.01, 0.01), 2);
    const box = new Box3(new Vector3(-5000, -5000, -5000), new Vector3(5000, 5000, 5000)).applyMatrix4(m);
    expect(box.min.x).toBeCloseTo(448, 3);
    expect(box.max.x).toBeCloseTo(552, 3);
    expect(box.min.y).toBeCloseTo(-32, 3);
    // Without a place of its own (a part drawn on its own), about its centre.
    const plain = new Box3(new Vector3(0, 0, 0), new Vector3(100, 50, 20)).applyMatrix4(shellMatrix(null, new Vector3(50, 25, 10), new Vector3(100, 50, 20), new Vector3(1, 1, 1), 2));
    expect(plain.min.toArray()).toEqual([-2, -2, -2]);
    expect(plain.max.toArray()).toEqual([102, 52, 22]);
  });

  it("on every engine look and a coach (Blender cars, their paint merged): no bigger than the car, round it", async () => {
    // (A bug report, 2026-12-01: an express engine's card open, its train's shells were metres across, up in the sky over
    // a zoomed-out view: docs/agents/reports/2026-12-01-sky-shapes-zoomed-out.txt.)
    await loadBlenderModels();
    const mats = stableMaterials();
    const view = new TrainView(mats);
    for (const [kind, look] of [
      ["engine", "electric"],
      ["engine", "classic"],
      ["engine", "express"],
      ["passenger", "classic"],
    ] as const) {
      const model = buildCarModel(kind, mats, 0, look);
      const shells = shellsOf(view, model.root);
      expect(shells.length, `${kind} ${look}`).toBeGreaterThan(2);
      model.root.updateMatrixWorld(true);
      const car = new Box3();
      model.root.traverse((o) => {
        if ((o as Mesh).isMesh && !shells.includes(o as Mesh) && o.name !== "shadow") car.union(new Box3().setFromObject(o, true));
      });
      const length = CAR_SPECS[kind].length;
      for (const level of ["trainMatrix", "carMatrix"] as const) {
        for (const shell of shells) {
          shell.matrix.copy(shell.userData[level] as Matrix4);
          shell.updateMatrixWorld(true);
          const box = new Box3().setFromObject(shell, true);
          const what = `${kind} ${look} ${level} ${box.min.toArray().map(Math.round)} ${box.max.toArray().map(Math.round)}`;
          // Within the car's own box, give or take the rim (a few mm).
          expect(box.min.x, what).toBeGreaterThan(car.min.x - 6);
          expect(box.max.x, what).toBeLessThan(car.max.x + 6);
          expect(box.min.y, what).toBeGreaterThan(car.min.y - 6);
          expect(box.max.y, what).toBeLessThan(car.max.y + 6);
          expect(box.max.z - box.min.z, what).toBeLessThan(car.max.z - car.min.z + 12);
          expect(box.max.x - box.min.x, what).toBeLessThan(length + 20);
        }
      }
      disposeObject(model.root);
    }
  });
});

describe("a car's matrices, composed only where it moves", () => {
  it("a moving car, its wheels, a crane posed and its shells: world matrices right after each frame's update", async () => {
    await loadBlenderModels();
    const { createSnapshot, CAR_BY_INDEX } = await import("../sim");
    const { poseCrane } = await import("../catalogue/assets/breakdown-crane");
    const { staleMatrices } = await import("./still");
    const { Scene } = await import("three");
    const view = new TrainView(stableMaterials());
    view.nameOf = () => "";
    const scene = new Scene().add(view.group);
    const snap = createSnapshot(4);
    const kinds = (["engine", "crane", "van"] as const).map((k) => CAR_BY_INDEX.indexOf(k));
    snap.count = 3;
    kinds.forEach((k, i) => {
      snap.ids[i] = i + 1;
      snap.kinds[i] = k;
      snap.trainIds[i] = 1;
    });
    const place = (x: number, heading: number) => {
      for (let i = 0; i < snap.count; i++) snap.transforms.set([x + i * 100, 0, 50, heading, 0, 0], i * 6);
    };
    const check = () => {
      scene.updateMatrixWorld();
      expect(staleMatrices(view.group)).toEqual([]);
      const local = new Matrix4();
      const want = new Matrix4();
      view.group.traverse((o) => {
        if (o === view.group) return;
        local.copy(o.userData.ownMatrix ? o.matrix : local.compose(o.position, o.quaternion, o.scale));
        want.multiplyMatrices(o.parent!.matrixWorld, local);
        for (let i = 0; i < 16; i++) expect(o.matrixWorld.elements[i]).toBeCloseTo(want.elements[i], 2);
      });
    };
    place(0, 0);
    view.update(snap, 1 / 30);
    check();
    // Every part of a car keeps its matrix (it moves with the car).
    let composing = 0;
    view.group.traverse((o) => (composing += o !== view.group && o.matrixAutoUpdate ? 1 : 0));
    expect(composing).toBe(0);
    // Running: moved and turned, its wheels round.
    place(300, 0.4);
    view.update(snap, 1 / 30);
    check();
    // A crane slewed, its rope paid out.
    const crane = view.carObject(snap.ids[1])!;
    poseCrane(crane, 0.7, 120);
    check();
    // Its card open: its train's shells, where its parts are.
    view.setSelected(snap.ids[0]);
    view.update(snap, 1 / 30);
    check();
  });
});

describe("a new world", () => {
  it("draws its own cars, not the last world's for the same ids", async () => {
    await loadBlenderModels();
    const { createSnapshot, CAR_BY_INDEX } = await import("../sim");
    const view = new TrainView(stableMaterials());
    const snap = createSnapshot(4);
    snap.count = 1;
    snap.ids[0] = 2;
    snap.trainIds[0] = 1;
    snap.kinds[0] = CAR_BY_INDEX.indexOf("hopper");
    view.update(snap, 1 / 30);
    expect(view.carObject(2)!.userData.carKind).toBe("hopper");
    view.clear();
    expect(view.group.children).toHaveLength(0);
    snap.kinds[0] = CAR_BY_INDEX.indexOf("passenger");
    view.update(snap, 1 / 30);
    expect(view.carObject(2)!.userData.carKind).toBe("passenger");
  });
});
