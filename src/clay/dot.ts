import type { BufferGeometry, Mesh } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clayMesh } from "./material.ts";
import { CLAY } from "./palette.ts";
import { roll } from "./shapes.ts";

export const DOT_SIZE = 0.27;

type Ball = { x?: number; y?: number; z?: number; size: number; color: string; seed: number };

export function ball({ x = 0, y = 0, z = 0, size, color, seed }: Ball): BufferGeometry {
  const path: [number, number][] = [
    [x - 0.01, y],
    [x + 0.01, y],
  ];
  return roll(path, size, color, seed, z, 2);
}

// a little ball with eyes, who lives on the i of the loading sign
export function clayDot(variation = 0): Mesh {
  const eyes = [-0.115, 0.115].flatMap((x, i) => [
    ball({ x, y: 0.07, z: 0.52, size: 0.088, color: CLAY.white, seed: 90 + i }),
    ball({ x: x + 0.012, y: 0.06, z: 0.6, size: 0.042, color: CLAY.ink, seed: 95 + i }),
  ]);
  const body = ball({ z: 0.27, size: DOT_SIZE, color: CLAY.orange, seed: 80 + variation });
  return clayMesh(mergeGeometries([body, ...eyes]), "dot");
}
