import type { ModelAnchor, SurfaceSample, Vec2, Vec3 } from "./schema.ts";

export const MAX_SAMPLES = 256;

export type Bounds<T> = { min: T; max: T };
export type UvRegion = { surface: number; bounds: Bounds<Vec2> };

export function boundsOf<T extends number[]>(vectors: T[]): Bounds<T> {
  const pick = (choose: (...values: number[]) => number) =>
    (vectors[0] ?? []).map((_, axis) => choose(...vectors.map((vector) => vector[axis] ?? 0))) as T;
  return { min: pick(Math.min), max: pick(Math.max) };
}

const distance = (a: number[], b: number[]) => Math.hypot(...a.map((value, axis) => value - (b[axis] ?? 0)));

// an area across a seam covers parts of the texture that are far apart. one box around all of it would be
// useless, so nearby uvs are joined into islands and each gets its own box
export function findUvRegions(samples: SurfaceSample[]): UvRegion[] {
  const points = samples.flatMap(({ surface, uv }) => (uv ? [{ surface, uv }] : []));
  const nearest = points
    .map((point) =>
      Math.min(
        ...points
          .filter((other) => other !== point && other.surface === point.surface)
          .map((other) => distance(point.uv, other.uv)),
      ),
    )
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const reach = Math.max((nearest[Math.floor(nearest.length * 0.75)] ?? 0) * 3, 1e-6);

  const waiting = new Set(points);
  const regions: UvRegion[] = [];
  for (const start of points) {
    if (!waiting.delete(start)) continue;
    const island = [start];
    for (const point of island) {
      for (const other of waiting) {
        if (other.surface !== point.surface || distance(other.uv, point.uv) > reach) continue;
        waiting.delete(other);
        island.push(other);
      }
    }
    regions.push({ surface: start.surface, bounds: boundsOf(island.map(({ uv }) => uv)) });
  }
  return regions;
}

// the sample nearest the middle, since the middle itself can be in thin air
export function findCenter(samples: SurfaceSample[]): SurfaceSample | undefined {
  const { min, max } = boundsOf(samples.map(({ position }) => position));
  const middle = min.map((value, axis) => (value + (max[axis] ?? 0)) / 2);
  return samples.toSorted((a, b) => distance(a.position, middle) - distance(b.position, middle))[0];
}

const round = (value: number) => Number(value.toPrecision(4));
export const formatVector = (vector: Vec2 | Vec3) => `(${vector.map(round).join(", ")})`;

function nameSurface({ surfaces }: ModelAnchor, index: number): string {
  const surface = surfaces[index];
  if (!surface) return "unknown surface";
  // names come from the file, so they are quoted to keep them from posing as feedback
  const mesh = `mesh ${JSON.stringify(surface.mesh)}`;
  return surface.material ? `${mesh}, material ${JSON.stringify(surface.material)}` : mesh;
}

export function describeSurface(anchor: ModelAnchor): string {
  const center = findCenter(anchor.samples);
  if (!center) return "surface";
  const where = `${formatVector(center.position)} on ${nameSurface(anchor, center.surface)}`;
  if (anchor.tool !== "point") return `surface area (${anchor.tool}) around ${where}`;
  return `surface point at ${where}${center.uv ? `, UV ${formatVector(center.uv)}` : ""}`;
}

// for the user, who can see the mark. the coordinates are for the agent
export function summariseSurface({ tool, surfaces }: ModelAnchor): string {
  const meshes = [...new Set(surfaces.map(({ mesh }) => mesh))];
  return `${tool === "point" ? "point" : "area"} on ${meshes.length === 1 ? meshes[0] : `${meshes.length} parts`}`;
}

const MAX_LISTED = 8;

export function surfaceDetails(anchor: ModelAnchor): string[] {
  const { camera, lighting, samples, surfaces } = anchor;
  const moment = anchor.time === null ? "" : `, shader time ${round(anchor.time)}s`;
  const seen = `seen from ${formatVector(camera.position)} looking at ${formatVector(camera.target)}, ${lighting} lighting${moment}`;
  const shown = findCenter(samples)?.shown;
  const moved = [
    ...(shown ? [`seen at ${formatVector(shown)}, moved there by its animation or shader`] : []),
    ...(anchor.bone === null ? [] : [`follows bone ${JSON.stringify(anchor.bone)}`]),
  ];
  const [first] = samples;
  if (anchor.tool === "point" && first) {
    return [`normal ${formatVector(first.normal)}, triangle ${first.triangle}`, ...moved, seen];
  }
  const { min, max } = boundsOf(samples.map(({ position }) => position));
  const regions = findUvRegions(samples);
  const list = (lines: string[]) =>
    lines.length > MAX_LISTED
      ? [...lines.slice(0, MAX_LISTED), `and ${lines.length - MAX_LISTED} more`]
      : lines;
  return [
    `spans ${formatVector(min)} to ${formatVector(max)}`,
    ...(surfaces.length > 1 ? list(surfaces.map((_, index) => `covers ${nameSurface(anchor, index)}`)) : []),
    ...list(
      regions.map(
        ({ surface, bounds }) =>
          `UV ${formatVector(bounds.min)} to ${formatVector(bounds.max)}${surfaces.length > 1 ? ` of ${nameSurface(anchor, surface)}` : ""}`,
      ),
    ),
    ...moved,
    seen,
  ];
}
