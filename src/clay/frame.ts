import type { Mesh } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clayMesh } from "./material.ts";
import { CLAY } from "./palette.ts";
import { type Point, roll } from "./shapes.ts";

export const FRAME: readonly string[] = [
  CLAY.blue,
  CLAY.yellow,
  CLAY.red,
  CLAY.green,
  CLAY.pink,
  CLAY.orange,
  CLAY.violet,
];

// a rounded rectangle of clay rolls, one colour after another
export function clayFrame(width: number, height: number, radius: number, colors: readonly string[]): Mesh {
  const corner = Math.min(0.6, height / 6);
  const [x, y] = [width / 2 - corner, height / 2 - corner];
  const path: Point[] = [];
  const line = (from: Point, to: Point) => {
    const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.3);
    for (let i = 0; i < steps; i++)
      path.push([from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]);
  };
  const bend = (cx: number, cy: number, from: number) => {
    for (let i = 0; i < 10; i++) {
      const angle = ((from - i * 9) * Math.PI) / 180;
      path.push([cx + Math.cos(angle) * corner, cy + Math.sin(angle) * corner]);
    }
  };
  line([-x, y + corner], [x, y + corner]);
  bend(x, y, 90);
  line([x + corner, y], [x + corner, -y]);
  bend(x, -y, 0);
  line([x, -y - corner], [-x, -y - corner]);
  bend(-x, -y, -90);
  line([-x - corner, -y], [-x - corner, y]);
  bend(-x, y, 180);

  const rolls = colors.map((color, i) => {
    const from = Math.floor((i / colors.length) * path.length);
    const to = Math.floor(((i + 1) / colors.length) * path.length) + 1;
    const points = Array.from({ length: to - from + 1 }, (_, j) => path[(from + j) % path.length] as Point);
    return roll(points, radius, color, 40 + i * 3, radius * 0.7);
  });
  return clayMesh(mergeGeometries(rolls), "frame");
}
