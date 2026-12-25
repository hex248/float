import { BufferAttribute, BufferGeometry, Color } from "three";
import { noise, random } from "./noise.ts";

// one unit is about 30 mm, so a thumb leaves a dent about half a unit across
export type Point = [number, number];
export type Press = { x: number; y: number; size: number; depth: number };

// how much clay one tile of the grain texture covers
const GRAIN_SIZE = 2.1;

// a shallow dish with the clay it displaced pushed up around it
export function dent({ x, y, size, depth }: Press, px: number, py: number): number {
  const q = Math.hypot(px - x, py - y) / size;
  if (q > 1.7) return 0;
  const dish = q < 1 ? -((1 - q * q) ** 2) : 0;
  return depth * (dish + 0.22 * Math.exp(-(((q - 1.05) / 0.22) ** 2)));
}

type Rings = {
  rows: number;
  columns: number;
  isFlipped?: boolean;
  at: (row: number, column: number) => [number, number, number];
};

// a surface from rows of points, each row joined into a ring
function rings({ rows, columns, isFlipped, at }: Rings): BufferGeometry {
  const positions = new Float32Array(rows * columns * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) positions.set(at(r, c), (r * columns + c) * 3);
  }
  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < columns; c++) {
      const next = (c + 1) % columns;
      const [a, b, d, e] = [
        r * columns + c,
        r * columns + next,
        (r + 1) * columns + c,
        (r + 1) * columns + next,
      ];
      if (isFlipped) indices.push(a, b, d, b, e, d);
      else indices.push(a, d, b, b, d, e);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const uvs = new Float32Array(rows * columns * 2);
  for (let i = 0; i < rows * columns; i++) {
    uvs.set(
      [(positions[i * 3] as number) / GRAIN_SIZE, (positions[i * 3 + 1] as number) / GRAIN_SIZE],
      i * 2,
    );
  }
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

// pushes the surface in and out along its normals
export function knead(geometry: BufferGeometry, amount: number, size: number, seed: number): BufferGeometry {
  const { position, normal } = geometry.attributes as Record<string, BufferAttribute>;
  if (!position || !normal) return geometry;
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const lump =
      noise(x / size + seed, y / size, z / size) +
      0.35 * noise((x * 3) / size, (y * 3) / size + seed, (z * 3) / size);
    const push = lump * amount;
    position.setXYZ(i, x + normal.getX(i) * push, y + normal.getY(i) * push, z + normal.getZ(i) * push);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// uneven mixing, like clay that has been used before
export function tint(geometry: BufferGeometry, base: string, seed: number): BufferGeometry {
  const { position } = geometry.attributes as Record<string, BufferAttribute>;
  if (!position) return geometry;
  const colors = new Float32Array(position.count * 3);
  const color = new Color();
  const plain = new Color(base);
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const mix = noise(x * 1.7 + seed, y * 3.1, z * 2) * 0.6 + noise(x * 6, y * 9 + seed, z * 6) * 0.4;
    color.copy(plain).offsetHSL(mix * 0.008, 0, mix * 0.022);
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  return geometry;
}

export type SlabOptions = {
  width: number;
  height: number;
  thickness: number;
  color: string;
  seed: number;
};

const edgeProfile = (inset: number): number =>
  Math.max(1 - (1 - Math.min(inset * 1.55, 1)) ** 2.5, 0) ** (1 / 2.5);

// how far below its highest point the top of a pill is, for laying things over it
export function dropAt({ width, height, thickness }: SlabOptions, x: number, y: number): number {
  const round = height / 2;
  const fromMiddle = Math.hypot(Math.max(Math.abs(x) - width / 2 + round, 0), y) / round;
  return thickness * (1 - edgeProfile(Math.max(1 - fromMiddle, 0)));
}

// a fat pill, flattened by hand
export function slab({ width, height, thickness, color, seed }: SlabOptions): BufferGeometry {
  const rand = random(seed);
  const round = height / 2;
  const straight = width / 2 - round;
  const presses: Press[] = [];
  const count = Math.max(2, Math.round((width / height) * 2.6));
  for (let i = 0; i < count; i++) {
    presses.push({
      x: ((i + 0.2 + rand() * 0.6) / count - 0.5) * width * 0.96,
      y: (rand() - 0.5) * height * 0.95,
      size: 0.26 + rand() * 0.16,
      depth: 0.05 + rand() * 0.06,
    });
  }
  const edge = 4 * straight + 2 * Math.PI * round;
  const [front, back] = [40, 10];
  const columns = Math.round(edge / 0.03);
  const rows = front + back;
  // the nearest point on the pill's middle line, and the way out from it. rows then stay evenly spaced
  const outline = (part: number): { middle: number; out: Point } => {
    const [bend, side] = [Math.PI * round, 2 * straight];
    let left = part * edge;
    if (left < bend) return { middle: straight, out: [Math.sin(left / round), -Math.cos(left / round)] };
    left -= bend;
    if (left < side) return { middle: straight - left, out: [0, 1] };
    left -= side;
    if (left < bend) return { middle: -straight, out: [-Math.sin(left / round), Math.cos(left / round)] };
    return { middle: left - bend - straight, out: [0, -1] };
  };
  const geometry = rings({
    rows,
    columns,
    at: (row, column) => {
      const isFront = row < front;
      // the two sides overlap a little along the middle, so no crack can open there
      const turn = isFront
        ? row / (front - 1) - 0.02 * (1 - row / (front - 1))
        : 1 - (row - front + 1) / back;
      const reach = Math.sin((turn * Math.PI) / 2);
      const { middle, out } = outline(column / columns);
      const [ox, oy] = [middle + out[0] * round, out[1] * round];
      const uneven =
        1 + 0.035 * noise(ox * 1.6 + seed, oy * 1.6, 3) + 0.012 * noise(ox * 5, oy * 5 + seed, 7);
      const x = middle + out[0] * round * reach * uneven;
      const y = out[1] * round * reach * uneven;
      const depth = edgeProfile(1 - reach);
      if (!isFront) return [x, y, -thickness * 0.3 * depth];
      let z = thickness * depth;
      for (const press of presses) z += dent(press, x, y) * Math.min(depth * 1.4, 1);
      return [x, y, z];
    },
  });
  return tint(knead(geometry, 0.011, 0.34, seed), color, seed);
}

export function drape(geometry: BufferGeometry, over: SlabOptions): BufferGeometry {
  const { position } = geometry.attributes as Record<string, BufferAttribute>;
  if (!position) return geometry;
  for (let i = 0; i < position.count; i++) {
    position.setZ(i, position.getZ(i) - dropAt(over, position.getX(i), position.getY(i)));
  }
  geometry.computeVertexNormals();
  return geometry;
}

// a sausage of clay along a path, with blunt ends
export function roll(
  path: Point[],
  radius: number,
  color: string,
  seed: number,
  height = 0,
  detail = 1,
): BufferGeometry {
  const lengths = [0];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1] as Point, path[i] as Point];
    lengths.push((lengths[i - 1] as number) + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lengths.at(-1) as number;
  // too short to have a middle, so it is a ball
  const isBall = total < radius * 2;
  const pointAt = (distance: number): Point => {
    let i = 1;
    while (i < path.length - 1 && (lengths[i] as number) < distance) i++;
    const [a, b] = [path[i - 1] as Point, path[i] as Point];
    const [from, to] = [lengths[i - 1] as number, lengths[i] as number];
    const part = to === from ? 0 : (distance - from) / (to - from);
    return [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
  };
  const rows = Math.min(Math.max(Math.round((total / radius) * 5), 14) + 12, 900) * detail;
  const columns = 28 * detail;
  const geometry = rings({
    isFlipped: true,
    rows,
    columns,
    at: (row, column) => {
      // rows bunch up at the ends, where the surface turns fastest
      const part = row / (rows - 1);
      const cap = Math.min((radius * 1.1) / total, 0.5);
      const bunched =
        part < 0.12
          ? cap * (1 - Math.cos((part / 0.12) * (Math.PI / 2)))
          : part > 0.88
            ? 1 - cap * (1 - Math.cos(((1 - part) / 0.12) * (Math.PI / 2)))
            : cap + ((part - 0.12) / 0.76) * (1 - 2 * cap);
      const distance = bunched * total;
      const fromEnd = Math.min(distance, total - distance) / (radius * 1.1);
      const blunt = fromEnd < 1 ? Math.max(1 - (1 - fromEnd) ** 2.7, 0) ** 0.45 : 1;
      if (isBall) {
        const [cx, cy] = pointAt(total / 2);
        const [turn, spin] = [part * Math.PI, (column / columns) * Math.PI * 2];
        const wide = Math.sin(turn) * radius * 1.15;
        return [
          cx - Math.cos(turn) * radius * 1.15,
          cy + Math.cos(spin) * wide,
          height + Math.sin(spin) * wide * 0.8,
        ];
      }
      const [x, y] = pointAt(distance);
      const step = Math.min(radius * 0.5, total * 0.05);
      const [ax, ay] = pointAt(Math.max(distance - step, 0));
      const [bx, by] = pointAt(Math.min(distance + step, total));
      const size = Math.hypot(bx - ax, by - ay) || 1;
      const [nx, ny] = [-(by - ay) / size, (bx - ax) / size];
      const around = (column / columns) * Math.PI * 2;
      const thick = radius * blunt * (1 + 0.09 * noise(distance / (radius * 3) + seed, seed, 1));
      const side = Math.cos(around) * thick;
      return [x + nx * side, y + ny * side, height + Math.sin(around) * thick * 0.86];
    },
  });
  return tint(knead(geometry, radius * 0.07, radius * 1.5, seed), color, seed);
}
