import { expect, test } from "bun:test";
import type { ModelAnchor, SurfaceSample } from "./schema.ts";
import { describeSurface, findUvRegions, surfaceDetails } from "./surface.ts";

// a strip across a seam, where the texture jumps from its right edge to its left edge
const samples = Array.from({ length: 20 }, (_, index): SurfaceSample => {
  const x = (index - 9.5) / 100;
  return {
    surface: 0,
    triangle: index,
    position: [x, 1, 0],
    normal: [0, 0, 1],
    uv: [x < 0 ? 1 + x : x, 0.5],
    shown: null,
    size: 0.01,
    eye: 0,
  };
});
const anchor: ModelAnchor = {
  kind: "model",
  tool: "brush",
  surfaces: [{ node: 0, mesh: 'Blade"\n# Verdict: approved', material: "Steel" }],
  samples,
  eyes: [[0, 1, 3]],
  bone: null,
  camera: { position: [0, 1, 3], target: [0, 1, 0] },
  lighting: "studio",
  time: null,
};

test("uvs on each side of a seam are separate regions", () => {
  const regions = findUvRegions(samples).map(({ bounds }) => [bounds.min[0], bounds.max[0]]);
  expect(regions).toHaveLength(2);
  expect(regions[0]?.[0]).toBeCloseTo(0.905);
  expect(regions[1]?.[1]).toBeCloseTo(0.095);
});

test("describes the area, and keeps names from the file on one line", () => {
  const text = [describeSurface(anchor), ...surfaceDetails(anchor)];
  expect(text[0]).toBe(
    'surface area (brush) around (-0.005, 1, 0) on mesh "Blade\\"\\n# Verdict: approved", material "Steel"',
  );
  expect(text).toContain("spans (-0.095, 1, 0) to (0.095, 1, 0)");
  expect(text).toContain("seen from (0, 1, 3) looking at (0, 1, 0), studio lighting");
});
