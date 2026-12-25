import { Group, type Mesh } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { write } from "../src/clay/letters.ts";
import { clayMesh } from "../src/clay/material.ts";
import { roll } from "../src/clay/shapes.ts";
import { Stage } from "../src/clay/stage.ts";
import { CLAY, FLOAT, SHADOW } from "../src/palette.ts";

// the dot of the i hops off, bounces along every letter and somersaults back round to its own
const WORD = "loading";
const HOME = 4;
const REST = 5;
const HOP = 4;
const SOMERSAULT = 9;
const SIZE = 0.27;
const BASELINE = -0.5;
// a kneaded copy for every few frames, as clay never keeps still between photos
const COPIES = 3;
const VIEW = { width: 8.8, height: 4.7, tilt: -0.3, shadow: SHADOW };
const SCALE = 200;

type Landing = { frame: number; letter: number };
const landings: Landing[] = [];
let frames = REST;
for (let i = 1; i <= WORD.length; i++) {
  const letter = (HOME + i) % WORD.length;
  frames += letter === 0 ? SOMERSAULT : HOP;
  landings.push({ frame: frames, letter });
}

const ball = (x: number, y: number, z: number, size: number, color: string, seed: number) =>
  roll(
    [
      [x - 0.01, y],
      [x + 0.01, y],
    ],
    size,
    color,
    seed,
    z,
    2,
  );

const strokes = write(WORD, 1, 0.5).letters;
// carries on over where it began, as a gap at this size reads as a c
const [o] = strokes[1] ?? [];
o?.push(...o.slice(1, 6));
// the dot is the one thing on the i that moves
strokes[HOME] = (strokes[HOME] ?? []).slice(0, 1);
const letters = strokes.map((lines, i) => {
  const points = lines.flat();
  const top = Math.max(...points.map(([, y]) => y));
  const peak = points.filter(([, y]) => y > top - 0.02);
  const x = peak.reduce((sum, [px]) => sum + px, 0) / peak.length;
  const copies = Array.from({ length: COPIES }, (_, copy) =>
    clayMesh(
      mergeGeometries(
        lines.map((line, j) =>
          roll(
            line.map(([px, py]) => [px - x, py - BASELINE]),
            0.17,
            FLOAT[i % FLOAT.length] as string,
            5 + i * 7 + j + copy * 0.35,
            0.13 + j * 0.05,
            2,
          ),
        ),
      ),
      WORD[i] as string,
    ),
  );
  return { x, top: top - BASELINE + 0.17, copies };
});
const dots = Array.from({ length: COPIES }, (_, copy) =>
  clayMesh(
    mergeGeometries([
      ball(0, 0, 0.27, SIZE, CLAY.orange, 80 + copy * 0.35),
      ...[-0.115, 0.115].flatMap((x, i) => [
        ball(x, 0.07, 0.52, 0.088, CLAY.white, 90 + i),
        ball(x + 0.012, 0.06, 0.6, 0.042, "#1d1a22", 95 + i),
      ]),
    ]),
    "dot",
  ),
);

// how far down a letter is pushed: hard as it is landed on, then a wobble
function squashOf(letter: number, frame: number): number {
  const landing = landings.find((one) => one.letter === letter) as Landing;
  const since = (((frame - landing.frame) % frames) + frames) % frames;
  const force = letter === 0 ? 0.42 : 0.3;
  return force * Math.exp(-since / 2.6) * Math.cos(since * 1.25);
}
const topOf = (letter: number, frame: number) =>
  BASELINE + (letters[letter]?.top ?? 0) * (1 - squashOf(letter, frame));

function placeDot(mesh: Mesh, frame: number): void {
  const next = landings.findIndex((one) => one.frame > frame);
  const to = landings[next] as Landing;
  const from = landings[next - 1] ?? { frame: 0, letter: HOME };
  const left = from.letter === HOME ? REST : from.frame;
  const [a, b] = [letters[from.letter]?.x ?? 0, letters[to.letter]?.x ?? 0];
  const part = (frame - left) / (to.frame - left);
  let stretch = 0;
  if (part <= 0) {
    // home again: settles, looks about, then crouches to jump
    const settled = Math.max(squashOf(HOME, frame) * 0.75, -0.1);
    stretch = frame === REST ? -0.32 : frame === REST - 1 ? -0.2 : -settled;
    mesh.position.set(a, topOf(HOME, frame) + SIZE * 1.1 * (1 + stretch), 0);
  } else {
    const isBack = to.letter === 0;
    const [start, end] = [topOf(from.letter, frame), topOf(to.letter, to.frame)];
    const height = isBack ? 1.35 : 0.62;
    const arc = 4 * part * (1 - part);
    stretch = isBack ? 0.05 : 0.2 * Math.abs(1 - 2 * part);
    const lean = Math.max(-1, Math.min(1, b - a)) * (0.5 - part);
    mesh.position.set(
      a + (b - a) * part,
      start + (end - start) * part + arc * height + SIZE * 1.1 * (1 + stretch),
      0,
    );
    mesh.rotation.z = isBack ? part * Math.PI * 2 : -lean * 0.7;
  }
  if (landings.some((one) => one.frame === frame && one.letter !== HOME)) {
    stretch = -0.24;
    const at = landings.find((one) => one.frame === frame) as Landing;
    mesh.rotation.z = 0;
    mesh.position.set(letters[at.letter]?.x ?? 0, topOf(at.letter, frame) + SIZE * 1.1 * (1 + stretch), 0);
  }
  mesh.scale.set(1 / Math.sqrt(1 + stretch), 1 + stretch, 1);
}

const stage = new Stage();
const canvas = Object.assign(document.createElement("canvas"), {
  width: VIEW.width * SCALE,
  height: VIEW.height * SCALE,
});

function draw(frame: number): string {
  const copy = Math.floor(frame / 4) % COPIES;
  const scene = new Group();
  letters.forEach(({ x, copies }, i) => {
    const mesh = copies[copy] as Mesh;
    const squash = squashOf(i, frame);
    mesh.position.set(x, BASELINE, 0);
    mesh.scale.set(1 / Math.sqrt(1 - squash), 1 - squash, 1);
    scene.add(mesh);
  });
  const dot = dots[copy] as Mesh;
  dot.rotation.z = 0;
  placeDot(dot, frame);
  scene.add(dot);
  scene.position.y = -0.9;
  stage.draw(scene, VIEW, canvas);
  return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
}
Object.assign(window, { loading: { frames, draw } });
