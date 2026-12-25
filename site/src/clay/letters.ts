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
  l: { width: 0.02, strokes: [stem(0.01, 1.55, 0)] },
  n: { width: 0.8, strokes: [stem(0, 1, 0), arch] },
  o: { width: 0.94, strokes: [arc(0.47, 0.5, 0.47, 0.5, 60, 414)] },
  p: { width: 0.92, strokes: [stem(0, 1, -0.55), bowl(180)] },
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
  y: { width: 0.8, strokes: [cup, [[0.8, 1], [0.8, 0.3], ...arc(0.4, -0.12, 0.4, 0.42, 0, -145)]] },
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
