import { CanvasTexture, RepeatWrapping, type Texture } from "three";
import { random } from "./noise.ts";

const SIZE = 512;

// fine grain and a few fingerprints, as a tile of surface slopes
export function grainTexture(): Texture {
  const rand = random(8);
  const heights = new Float32Array(SIZE * SIZE);
  const at = (x: number, y: number) => ((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE);
  for (const [cells, amount] of [
    [150, 0.35],
    [60, 0.6],
    [22, 0.9],
  ] as const) {
    const lattice = Float32Array.from({ length: cells * cells }, () => rand() - 0.5);
    const cell = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)] as number;
    for (let i = 0; i < heights.length; i++) {
      const [x, y] = [((i % SIZE) * cells) / SIZE, (Math.floor(i / SIZE) * cells) / SIZE];
      const [ix, iy] = [Math.floor(x), Math.floor(y)];
      const [u, v] = [(x - ix) ** 2 * (3 - 2 * (x - ix)), (y - iy) ** 2 * (3 - 2 * (y - iy))];
      const top = cell(ix, iy) * (1 - u) + cell(ix + 1, iy) * u;
      const bottom = cell(ix, iy + 1) * (1 - u) + cell(ix + 1, iy + 1) * u;
      heights[i] = (heights[i] as number) + (top * (1 - v) + bottom * v) * amount;
    }
  }
  for (let print = 0; print < 4; print++) {
    const [cx, cy, turn] = [rand() * SIZE, rand() * SIZE, rand() * Math.PI];
    for (let dy = -85; dy <= 85; dy++) {
      for (let dx = -85; dx <= 85; dx++) {
        const [x, y] = [dx * Math.cos(turn) + dy * Math.sin(turn), dy * Math.cos(turn) - dx * Math.sin(turn)];
        const inside = 1 - Math.hypot(x / 60, y / 82);
        if (inside <= 0) continue;
        const ridge = Math.sin(Math.hypot(x, (y + 22) * 0.75) * 0.78 + Math.sin(x * 0.05) * 1.4);
        const index = at(Math.round(cx + dx), Math.round(cy + dy));
        heights[index] = (heights[index] as number) + ridge * Math.min(inside * 3, 1) * 0.2;
      }
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  const image = context.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const slope = (a: number, b: number) => ((heights[a] as number) - (heights[b] as number)) * 0.42;
      const nx = slope(at(x - 1, y), at(x + 1, y));
      // canvas rows run down, and slopes are measured upwards
      const ny = slope(at(x, y + 1), at(x, y - 1));
      const size = Math.hypot(nx, ny, 1);
      image.data.set(
        [(nx / size + 1) * 127.5, (ny / size + 1) * 127.5, (1 / size + 1) * 127.5, 255],
        (y * SIZE + x) * 4,
      );
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}
