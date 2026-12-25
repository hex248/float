import type { Mesh } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { write } from "./letters.ts";
import { clayMesh, letGo, THICKNESS } from "./material.ts";
import { drape, roll, slab } from "./shapes.ts";

export type ButtonLook = {
  color: string;
  ink: string;
  seed: number;
  minWidth?: number;
};
const X_HEIGHT = 0.34;
// letters sit a little low, as seeing the pill from above moves its top up
const LOWERED = -0.04;

export const buttonWidth = (label: string, { minWidth = 0 }: { minWidth?: number }): number =>
  Math.max(write(label, X_HEIGHT).width + 0.95, minWidth);

export function clayButton(label: string, look: ButtonLook, hold = letGo()): Mesh {
  const { color, ink, seed, minWidth } = look;
  const { letters } = write(label, X_HEIGHT, 0.44, LOWERED);
  const shape = { width: buttonWidth(label, { minWidth }), height: 1, thickness: THICKNESS, color, seed };
  const lines = letters.flatMap((strokes, i) =>
    strokes.map((stroke, j) =>
      drape(roll(stroke, 0.06, ink, seed + i * 7 + j, THICKNESS + 0.025 + j * 0.012), shape),
    ),
  );
  return clayMesh(mergeGeometries([slab(shape), ...lines]), label, hold);
}

export function clayWord(text: string, colors: readonly string[], seed: number, detail = 1): Mesh {
  const lines = write(text, 1, 0.42).letters.flatMap((strokes, i) =>
    strokes.map((stroke, j) =>
      roll(stroke, 0.17, colors[i % colors.length] as string, seed + i * 7 + j, 0.13 + j * 0.05, detail),
    ),
  );
  return clayMesh(mergeGeometries(lines), text);
}
