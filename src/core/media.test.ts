import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFrame, parseGif } from "./gif.ts";
import { readMedia } from "./media.ts";
import { describeSpan, frameAt, insideFrame } from "./timing.ts";

const hasFfmpeg = Bun.which("ffmpeg") !== null;
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "float-test-"));
});
afterAll(() => rm(dir, { recursive: true }));

async function make(name: string, ...args: string[]): Promise<Buffer> {
  const path = join(dir, name);
  const { exitCode, stderr } = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...args, path]);
  if (exitCode !== 0) throw new Error(stderr.toString());
  return readFile(path);
}
const picture = (rate: string) => ["-f", "lavfi", "-i", `testsrc=size=64x48:rate=${rate}:duration=1`];
const tone = ["-f", "lavfi", "-i", "sine=duration=0.2"];
const read = (bytes: Buffer) => readMedia(bytes, "x");

describe.skipIf(!hasFfmpeg)("media made by ffmpeg", () => {
  test("reads the frame rate of videos", async () => {
    const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
    expect(read(await make("a.mp4", ...picture("24"), ...h264))?.timing?.fps).toBe(24);
    const ntsc = read(await make("b.mp4", ...picture("30000/1001"), ...h264));
    expect(ntsc?.timing?.fps).toBeCloseTo(29.97, 2);
    const webm = read(await make("c.webm", ...picture("30"), ...tone, "-c:v", "libvpx-vp9"));
    expect(webm).toEqual({ kind: "video", extension: "webm", timing: { fps: 30, starts: null } });
  });

  test("refuses what browsers cannot play", async () => {
    const mpeg = await make("d.mp4", ...picture("24"), "-c:v", "mpeg4");
    expect(() => read(mpeg)).toThrow("Encode it as H.264");
    const silent = await make("e.mp4", ...tone);
    expect(() => read(silent)).toThrow("no video in it");
  });

  test("recognises audio", async () => {
    for (const extension of ["wav", "mp3", "ogg", "flac"]) {
      expect(read(await make(`a.${extension}`, ...tone))?.extension).toBe(extension as "wav");
    }
  });

  test("decodes every gif frame to the same pixels as ffmpeg", async () => {
    const bytes = await make("a.gif", ...picture("10"));
    const raw = await make("a.rgb", "-i", join(dir, "a.gif"), "-f", "rawvideo", "-pix_fmt", "rgb24");
    const { width, height, frames, duration } = parseGif(bytes);
    expect([width, height, frames.length]).toEqual([64, 48, 10]);
    expect(duration).toBeCloseTo(1);
    const canvas = new Uint8Array(width * height * 3);
    for (const [index, frame] of frames.entries()) {
      decodeFrame(bytes, frame).forEach((color, pixel) => {
        if (color === frame.transparent) return;
        const x = frame.x + (pixel % frame.width);
        const y = frame.y + Math.floor(pixel / frame.width);
        canvas.set(frame.palette.subarray(color * 3, color * 3 + 3), (y * width + x) * 3);
      });
      const size = canvas.length;
      expect(Buffer.from(canvas).equals(raw.subarray(index * size, (index + 1) * size))).toBe(true);
    }
  });
});

test("turns times into frames", () => {
  const video = { fps: 30, starts: null };
  const gif = { fps: null, starts: [0, 0.1, 0.5] };
  expect(Array.from({ length: 300 }, (_, frame) => frameAt(video, frame / 30))).toEqual(
    Array.from({ length: 300 }, (_, frame) => frame),
  );
  expect([0.05, 0.1, 0.49, 0.5, 9].map((time) => frameAt(gif, time))).toEqual([0, 1, 1, 2, 2]);
  expect(insideFrame(gif, 0.2)).toBeCloseTo(0.3);
  expect(describeSpan({ start: 1.5, end: 2, clip: null }, video)).toBe(
    "from 1.5s (frame 45) to 2s (frame 60)",
  );
  expect(describeSpan({ start: 0.25, end: null, clip: "Walk" }, null)).toBe('at 0.25s in clip "Walk"');
});
