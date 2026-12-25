import type { Point } from "./shapes.ts";

// single lines to roll clay along. the x-height is 1
type Letter = { width: number; strokes: Point[][] };

function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Point[] {
  const steps = Math.max(6, Math.round(Math.abs(to - from) / 9));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry] as Point;
  });
}
// the join is hidden under the stem, which is at 0 degrees on the right and 180 on the left
const bowl = (join: 0 | 180) => arc(0.45, 0.5, 0.45, 0.5, join + 4, join + 356);
const stem = (x: number, from: number, to: number): Point[] => [
  [x, from],
  [x, (from + to) / 2],
  [x, to],
];
const arch: Point[] = [[0, 0.45], ...arc(0.4, 0.58, 0.4, 0.42, 170, 0), [0.8, 0]];
const cup: Point[] = [[0, 1], ...arc(0.4, 0.42, 0.4, 0.42, 180, 350)];

const LETTERS: Record<string, Letter> = {
  a: { width: 0.94, strokes: [bowl(0), stem(0.92, 1, 0)] },
  b: { width: 0.92, strokes: [stem(0, 1.55, 0), bowl(180)] },
  c: { width: 0.82, strokes: [arc(0.45, 0.5, 0.45, 0.5, 48, 312)] },
  d: { width: 0.94, strokes: [bowl(0), stem(0.92, 1.55, 0)] },
  e: { width: 0.9, strokes: [[[0.08, 0.5], [0.45, 0.5], ...arc(0.45, 0.5, 0.45, 0.5, 0, 312)]] },
  f: {
    width: 0.62,
    strokes: [
      [[0.24, 0], [0.24, 0.7], ...arc(0.54, 1.22, 0.3, 0.33, 180, 60)],
      [
        [-0.06, 0.95],
        [0.25, 0.96],
        [0.58, 0.95],
      ],
    ],
  },
  g: { width: 0.92, strokes: [bowl(0), [[0.92, 1], [0.92, 0.3], ...arc(0.48, -0.12, 0.44, 0.42, 0, -145)]] },
  h: { width: 0.8, strokes: [stem(0, 1.55, 0), arch] },
  i: {
    width: 0.02,
    strokes: [
      stem(0.01, 1, 0),
      [
        [-0.09, 1.44],
        [0.01, 1.46],
        [0.11, 1.44],
      ],
    ],
  },
  k: {
    width: 0.72,
    strokes: [
      stem(0, 1.55, 0),
      [
        [0.66, 0.98],
        [0.34, 0.68],
        [0.04, 0.44],
      ],
      [
        [0.26, 0.6],
        [0.48, 0.3],
        [0.72, 0],
      ],
    ],
  },
  l: { width: 0.02, strokes: [stem(0.01, 1.55, 0)] },
  m: {
    width: 1.24,
    strokes: [
      stem(0, 1, 0),
      [[0, 0.45], ...arc(0.31, 0.64, 0.31, 0.36, 170, 0), [0.62, 0]],
      [[0.62, 0.45], ...arc(0.93, 0.64, 0.31, 0.36, 170, 0), [1.24, 0]],
    ],
  },
  n: { width: 0.8, strokes: [stem(0, 1, 0), arch] },
  o: { width: 0.94, strokes: [arc(0.47, 0.5, 0.47, 0.5, 60, 414)] },
  p: { width: 0.92, strokes: [stem(0, 1, -0.55), bowl(180)] },
  r: { width: 0.52, strokes: [stem(0, 1, 0), [[0, 0.45], ...arc(0.4, 0.58, 0.4, 0.42, 170, 70)]] },
  s: {
    width: 0.72,
    strokes: [[...arc(0.36, 0.75, 0.32, 0.26, 40, 255), ...arc(0.36, 0.25, 0.35, 0.26, 75, -140)]],
  },
  t: {
    width: 0.58,
    strokes: [
      [[0.22, 1.4], [0.22, 0.6], ...arc(0.5, 0.28, 0.28, 0.28, 180, 290)],
      [
        [-0.08, 0.96],
        [0.22, 0.97],
        [0.56, 0.96],
      ],
    ],
  },
  u: { width: 0.8, strokes: [cup, stem(0.8, 1, 0)] },
  v: {
    width: 0.8,
    strokes: [
      [
        [0, 1],
        [0.2, 0.5],
        [0.4, 0.02],
        [0.6, 0.5],
        [0.8, 1],
      ],
    ],
  },
  w: {
    width: 1.2,
    strokes: [
      [
        [0, 1],
        [0.15, 0.5],
        [0.3, 0.03],
        [0.45, 0.45],
        [0.6, 0.85],
        [0.75, 0.45],
        [0.9, 0.03],
        [1.05, 0.5],
        [1.2, 1],
      ],
    ],
  },
  y: { width: 0.8, strokes: [cup, [[0.8, 1], [0.8, 0.3], ...arc(0.4, -0.12, 0.4, 0.42, 0, -145)]] },
  "0": { width: 0.84, strokes: [arc(0.42, 0.75, 0.42, 0.75, 80, 440)] },
  "1": {
    width: 0.4,
    strokes: [
      [
        [0, 1.18],
        [0.32, 1.5],
        [0.32, 0.7],
        [0.32, 0],
      ],
    ],
  },
  "2": {
    width: 0.8,
    strokes: [[...arc(0.4, 1.08, 0.38, 0.4, 165, -30), [0.35, 0.4], [0.02, 0.02], [0.4, 0], [0.84, 0]]],
  },
  "3": {
    width: 0.76,
    strokes: [[...arc(0.36, 1.12, 0.35, 0.36, 150, -80), ...arc(0.36, 0.38, 0.4, 0.38, 85, -150)]],
  },
  "4": {
    width: 0.86,
    strokes: [
      [
        [0.62, 0],
        [0.62, 0.7],
        [0.62, 1.5],
        [0.3, 0.95],
        [0, 0.42],
        [0.4, 0.42],
        [0.86, 0.42],
      ],
    ],
  },
  "5": {
    width: 0.78,
    strokes: [
      [[0.72, 1.48], [0.4, 1.48], [0.12, 1.48], [0.08, 0.82], ...arc(0.36, 0.46, 0.4, 0.46, 115, -150)],
    ],
  },
  "6": {
    width: 0.8,
    strokes: [[[0.6, 1.5], [0.28, 1.1], [0.04, 0.6], ...arc(0.4, 0.42, 0.38, 0.42, 170, 510)]],
  },
  "7": {
    width: 0.76,
    strokes: [
      [
        [0, 1.48],
        [0.4, 1.48],
        [0.76, 1.48],
        [0.5, 0.75],
        [0.26, 0],
      ],
    ],
  },
  "8": {
    width: 0.8,
    strokes: [arc(0.4, 1.12, 0.33, 0.37, 0, 360), arc(0.4, 0.4, 0.4, 0.4, 90, 450)],
  },
  "9": {
    width: 0.8,
    strokes: [[...arc(0.4, 1.06, 0.38, 0.42, 0, 345), [0.76, 0.8], [0.6, 0.4], [0.34, 0]]],
  },
  "✓": {
    width: 1.05,
    strokes: [
      [
        [0, 0.55],
        [0.2, 0.32],
        [0.4, 0.08],
        [0.7, 0.6],
        [1.05, 1.12],
      ],
    ],
  },
  "✗": {
    width: 0.95,
    strokes: [
      [
        [0, 1.02],
        [0.47, 0.52],
        [0.95, 0.02],
      ],
      [
        [0.95, 1.02],
        [0.47, 0.52],
        [0, 0.02],
      ],
    ],
  },
  " ": { width: 0.3, strokes: [] },
};

// letters centred on the middle of the line, each as a list of strokes
export function write(
  text: string,
  xHeight: number,
  gap = 0.44,
  raise = 0,
): { width: number; letters: Point[][][] } {
  const glyphs = [...text].map((character) => {
    const letter = LETTERS[character];
    if (!letter) throw new Error(`there is no clay letter for "${character}"`);
    return letter;
  });
  const width = glyphs.reduce((sum, glyph) => sum + glyph.width + gap, -gap);
  let pen = -width / 2;
  const letters = glyphs.map((glyph) => {
    const left = pen;
    pen += glyph.width + gap;
    return glyph.strokes.map((stroke) =>
      stroke.map(([x, y]) => [(left + x) * xHeight, (y - 0.5) * xHeight + raise] as Point),
    );
  });
  return { width: width * xHeight, letters: letters.filter((letter) => letter.length > 0) };
}
