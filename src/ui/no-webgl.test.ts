import mainSrc from "../main.ts?raw";
import { describe, expect, it } from "vitest";
import { webglWorks } from "./no-webgl";

describe("no WebGL", () => {
  it("says no when the canvas gives no WebGL 2 context", () => {
    expect(webglWorks(() => ({ getContext: () => null }))).toBe(false);
  });

  it("says yes when it does, and lets the probe's context go", () => {
    let lost = 0;
    const gl = { getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext: () => lost++ } : null) };
    expect(webglWorks(() => ({ getContext: () => gl }))).toBe(true);
    expect(lost).toBe(1);
  });

  it("is asked before the game is built, which shows the card instead (crash reports: 'Error creating WebGL context')", () => {
    const check = mainSrc.indexOf("if (!webglWorks())");
    const built = mainSrc.indexOf("boot(thumbs, opening, cloudNotes);");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(built);
    expect(mainSrc.slice(check, check + 200)).toContain("showNoWebgl(");
  });
});
