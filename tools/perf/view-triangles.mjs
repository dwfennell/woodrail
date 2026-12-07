// What a frame draws in view, by owner: the meshes inside the camera's frustum (as three culls them), their
// triangles (instances counted; a BatchedMesh's drawn instances), at the view the map opens with and at a few camera
// distances from it. For finding what to cull or simplify far off (`node tools/perf/view-triangles.mjs [<root with
// dist/>] [<map file>] [--dists 1500,3500,9000]`; an unminified build names the owners: `vite build --minify false`).
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { preview } from "vite";

const args = process.argv.slice(2);
const opt = (n, d) => (args.indexOf(`--${n}`) === -1 ? d : args[args.indexOf(`--${n}`) + 1]);
const [root = process.cwd(), mapFile] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const DISTS = opt("dists", "").split(",").filter(Boolean).map(Number);
const server = await preview({ root, preview: { port: 0 }, logLevel: "warn" });
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await page.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  localStorage.setItem("woodrail.stats.asked", "1");
});
await page.addInitScript(readFileSync(new URL("./instrument.js", import.meta.url), "utf8"));
await page.goto(server.resolvedUrls.local[0] + "?dev" + (mapFile ? "#load=" + readFileSync(mapFile, "utf8").trim() : ""));
await page.waitForFunction(() => window.woodrail?.title && (window.woodrail.title.shown || window.__perf.readyAt !== null), null, { timeout: 300000 });
await page.evaluate(() => {
  if (!window.woodrail.title.shown) return;
  document.querySelector(".title-card.mode-game button.primary")?.click();
  document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click();
  document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click();
});
await page.waitForFunction(() => window.__perf.readyAt !== null, null, { timeout: 300000 });
await page.evaluate(() => Promise.race([window.woodrail.settled(5), new Promise((r) => setTimeout(r, 90000))]));
const measure = () =>
  page.evaluate(async () => {
    const w = window.woodrail;
    // A frame drawn (culling and far detail settled for this view), then what's in its frustum.
    for (let k = 0; k < 3; k++) {
      const f0 = w.framesDrawn;
      w.invalidate();
      while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
    }
    const cam = w.camera;
    cam.updateMatrixWorld();
    // (The game's own Frustum, set for this view: three isn't on window.)
    const frustum = w.viewFrustum;
    frustum.setFromProjectionMatrix(cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse));
    const by = new Map();
    // Who owns each group (as `geometry.mjs` labels them): the game's views and their named groups.
    const owners = new Map();
    for (const k of Object.keys(w)) {
      try {
        const v = w[k];
        if (!v || typeof v !== "object") continue;
        if (v.isObject3D) owners.set(v, k);
        for (const kk of Object.keys(v)) if (v[kk]?.isObject3D && !owners.has(v[kk])) owners.set(v[kk], kk === "group" ? k : `${k}.${kk}`);
      } catch {}
    }
    const label = (x) => owners.get(x) ?? (x.name || (x.userData && Object.keys(x.userData).find((u) => !["cullBoxes", "maxDistance", "lod", "lodReach", "place"].includes(u))) || "");
    const owner = (o) => {
      const p = [];
      for (let x = o.parent; x && x !== w.scene; x = x.parent) {
        const l = label(x);
        if (l && p[0] !== l) p.unshift(l);
      }
      const kind = o.isInstancedMesh ? "InstancedMesh" : o.isBatchedMesh ? "BatchedMesh" : "Mesh";
      return `${p.slice(0, 2).join("/")}/${kind} [${Array.isArray(o.material) ? "multi" : o.material?.type}]`;
    };
    let total = 0;
    w.scene.traverseVisible((o) => {
      if (!o.isMesh) return;
      if (o.frustumCulled && frustum) {
        if (o.isBatchedMesh || o.isInstancedMesh) {
          if (!o.boundingSphere) o.computeBoundingSphere?.();
          const s = o.boundingSphere?.clone().applyMatrix4(o.matrixWorld);
          if (s && !frustum.intersectsSphere(s)) return;
        } else if (!frustum.intersectsObject(o)) return;
      }
      const g = o.geometry;
      const per = (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
      const range = Number.isFinite(g.drawRange.count) ? Math.min(g.drawRange.count / 3, per) : per;
      let tris = range * (o.isInstancedMesh ? o.count : 1);
      if (o.isBatchedMesh) {
        tris = 0;
        // (Its drawn instances' ranges.)
        const info = o._drawInfo ?? o._instanceInfo;
        const ranges = o._drawRanges ?? o._geometryInfo;
        if (info && ranges) for (const d of info) if (d.active !== false && d.visible !== false) tris += (ranges[d.geometryIndex]?.count ?? ranges[d.geometryIndex]?.reservedIndexCount ?? 0) / 3;
      }
      const k = owner(o);
      const e = by.get(k) ?? { meshes: 0, k: 0 };
      e.meshes++;
      e.k += tris / 1000;
      by.set(k, e);
      total += tris;
    });
    return { totalK: Math.round(total / 1000), dist: Math.round(cam.position.distanceTo(w.controls.target)), top: [...by].sort((a, b) => b[1].k - a[1].k).slice(0, 16).map(([k, v]) => [k, v.meshes, Math.round(v.k)]) };
  });
const show = (label, r) => {
  console.log(`${label}: camera ${r.dist} mm out, ${r.totalK}k triangles in view`);
  for (const [k, n, t] of r.top) console.log(`  ${String(t).padStart(6)}k  ${String(n).padStart(4)}  ${k}`);
};
show("opening view", await measure());
for (const d of DISTS) {
  await page.evaluate((d) => {
    const w = window.woodrail;
    const t = w.controls.target;
    const dir = w.camera.position.clone().sub(t).normalize();
    w.camera.position.copy(t.clone().add(dir.multiplyScalar(d)));
    w.controls.update?.();
    w.invalidate();
  }, d);
  await page.waitForTimeout(1500);
  show(`at ${d} mm`, await measure());
}
await b.close();
await server.close();
