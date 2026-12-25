import { Group, type Mesh } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ball, clayDot, DOT_SIZE } from "./dot.ts";
import { FRAME } from "./frame.ts";
import { write } from "./letters.ts";
import { clayMesh } from "./material.ts";
import { random } from "./noise.ts";
import { FLOAT } from "./palette.ts";
import { roll } from "./shapes.ts";

// "sent" pops up letter by letter, and the dot from the loading sign drops in as its full stop
const LETTER_EVERY = 2;
const DROP = 9;
const LAND = 15;
export const CHEER = { frames: 34, view: { width: 14, height: 8 } };
const BASELINE = -0.5;
const CRUMBS = 22;

// overshoots and settles, from 0 to 1
const spring = (since: number) => (since <= 0 ? 0 : 1 - Math.exp(-since / 1.7) * Math.cos(since * 1.2));

export function createCheer(): { group: Group; meshes: Mesh[]; pose: (frame: number) => void } {
  const group = new Group();
  const word = write("sent", 1, 0.5);
  const letters = word.letters.map((strokes, i) => {
    const xs = strokes.flat().map(([x]) => x);
    const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
    const color = FLOAT[i % FLOAT.length] as string;
    const lines = strokes.map((stroke, j) =>
      roll(
        stroke.map(([x, y]) => [x - middle, y - BASELINE]),
        0.17,
        color,
        5 + i * 7 + j,
        0.13 + j * 0.05,
        2,
      ),
    );
    const mesh = clayMesh(mergeGeometries(lines), "sent"[i] as string);
    mesh.position.set(middle - 0.35, BASELINE, 0);
    return mesh;
  });
  const dot = clayDot();
  const stop = word.width / 2 + 0.32;
  const rand = random(12);
  const crumbs = Array.from({ length: CRUMBS }, (_, i) => {
    const color = FRAME[i % FRAME.length] as string;
    const mesh = clayMesh(ball({ size: 0.07 + rand() * 0.07, color, seed: i }), "crumb");
    const angle = Math.PI * (0.12 + 0.76 * rand());
    const speed = 0.35 + rand() * 0.4;
    return { mesh, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
  });
  const meshes = [...letters, dot, ...crumbs.map(({ mesh }) => mesh)];
  group.add(...meshes);

  function pose(frame: number): void {
    letters.forEach((mesh, i) => {
      const popped = spring(frame - 1 - i * LETTER_EVERY);
      // the landing shakes every letter a little
      const shake = frame >= LAND ? 0.16 * Math.exp((LAND - frame) / 2) * Math.cos((frame - LAND) * 1.4) : 0;
      mesh.visible = popped > 0.02;
      mesh.scale.set(popped * (1 + shake / 2), popped * (1 - shake), Math.max(popped, 0.02));
    });
    placeDot(dot, frame, stop);
    for (const { mesh, vx, vy } of crumbs) {
      const since = frame - LAND;
      mesh.visible = since > 0 && since < 14;
      mesh.position.set(stop + vx * since, BASELINE + 0.2 + vy * since - 0.035 * since ** 2, 0.1);
      mesh.scale.setScalar(Math.min(1, (14 - since) / 5));
    }
  }
  return { group, meshes, pose };
}

function placeDot(dot: Mesh, frame: number, x: number): void {
  dot.visible = frame >= DROP;
  const part = Math.min((frame - DROP) / (LAND - DROP), 1);
  const since = frame - LAND;
  const squash = since < 0 ? -0.15 * part : 0.42 * Math.exp(-since / 2.4) * Math.cos(since * 1.25);
  dot.rotation.z = part < 1 ? -part * Math.PI * 2 : 0;
  dot.scale.set(1 / Math.sqrt(1 - squash), 1 - squash, 1);
  const rest = BASELINE - 0.17 + DOT_SIZE * 1.1 * (1 - squash);
  dot.position.set(x - (1 - part) * 1.6, rest + (1 - part * part) * 3.4, 0);
}
