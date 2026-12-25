import { Box3, BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { screenCoverage, SKY_CEILING, skyIntruders } from "./sky-check";

/** A camera far out over the land, as zoomed all the way out: 14 m off, looking down at the middle. */
function farCamera(): PerspectiveCamera {
  const c = new PerspectiveCamera(35, 2000 / 1272, 466, 40000);
  c.position.set(0, 8000, 11000);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
}

const mat = new MeshBasicMaterial();
const block = (w: number, h: number, x = 0, y = h / 2, z = 0) => {
  const m = new Mesh(new BoxGeometry(w, h, w), mat);
  m.position.set(x, y, z);
  return m;
};

describe("skyIntruders", () => {
  it("leaves the land's own things alone: low blocks, a tall hotel, a wide felt sheet", () => {
    const scene = new Scene();
    scene.add(block(48, 48), block(120, 600, 1500, 444, -2484), block(21000, 2));
    expect(skyIntruders(scene, farCamera())).toEqual([]);
  });

  it("names a block blown up into the sky, with how much of the screen it covers", () => {
    const scene = new Scene();
    const giant = block(4000, 6000, 1000, 3000, 0);
    giant.name = "giant";
    scene.add(block(48, 48), giant);
    const found = skyIntruders(scene, farCamera());
    expect(found).toHaveLength(1);
    expect(found[0].path.startsWith("giant<")).toBe(true);
    expect(found[0].coverage).toBeGreaterThan(0.1);
    expect(found[0].max[1]).toBeGreaterThan(SKY_CEILING);
  });

  it("checks each instance of an instanced mesh, and leaves out hidden things and the sky dome", () => {
    const scene = new Scene();
    const blocks = new InstancedMesh(new BoxGeometry(48, 48, 48), mat, 3);
    blocks.setMatrixAt(0, new Matrix4().makeTranslation(0, 24, 0));
    blocks.setMatrixAt(1, new Matrix4().makeTranslation(500, 24, 0));
    // A stray matrix: one block a hundred times its size.
    blocks.setMatrixAt(2, new Matrix4().makeScale(100, 100, 100).setPosition(0, 2400, 0));
    const hidden = new Group();
    hidden.visible = false;
    hidden.add(block(4000, 6000, 0, 3000, 0));
    const sky = block(60000, 60000, 0, 8000, 11000);
    sky.name = "sky";
    scene.add(blocks, hidden, sky);
    const found = skyIntruders(scene, farCamera());
    expect(found.map((f) => f.instance)).toEqual([2]);
  });

  it("counts a box round the camera as the whole screen", () => {
    const c = farCamera();
    expect(screenCoverage(new Box3(new Vector3(-100, 7900, 10900), new Vector3(100, 8100, 11100)), c)).toBe(1);
    expect(screenCoverage(new Box3(new Vector3(-10, 0, -10), new Vector3(10, 20, 10)), c)).toBeLessThan(0.001);
  });
});
