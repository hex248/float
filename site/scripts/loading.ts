// renders the clay loading sign: bun site/scripts/loading.ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { chromium } from "playwright-core";
import { POSES } from "../../src/clay/piece.ts";
import page from "./loading.html";

const server = Bun.serve({ port: 0, routes: { "/": page } });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--use-angle=gl", "--ignore-gpu-blocklist", "--enable-gpu"],
});
const tab = await browser.newPage();
await tab.goto(server.url.href);
await tab.waitForFunction(() => "loading" in window);
type Sign = { loading: { frames: number; draw: (frame: number) => string } };
const frames = await tab.evaluate(() => (window as unknown as Sign).loading.frames);
const dir = await mkdtemp(join(tmpdir(), "float-loading-"));
for (let i = 0; i < frames; i++) {
  const png = await tab.evaluate((frame) => (window as unknown as Sign).loading.draw(frame), i);
  await Bun.write(join(dir, `${String(i).padStart(3, "0")}.png`), Buffer.from(png, "base64"));
}
await browser.close();
await server.stop(true);

const out = process.argv[2] ?? `${import.meta.dir}/../public`;
const input = ["-v", "error", "-y", "-framerate", `${POSES}`, "-i", join(dir, "%03d.png")];
const flat =
  "split[a][b];[a]drawbox=c=white:t=fill:replace=1[w];[w][b]overlay=format=auto,scale=720:-2:flags=lanczos";
await $`ffmpeg ${input} -filter_complex ${flat} -c:v libwebp_anim -quality 60 -compression_level 6 -loop 0 ${out}/loading.webp`;
await $`ffmpeg ${input} -filter_complex ${`${flat},select=eq(n\\,3)`} -frames:v 1 -c:v libwebp -quality 80 ${out}/loading-still.webp`;
// see-through, as the app can be light or dark
const app = `${import.meta.dir}/../../src/web`;
const clear = "premultiply=inplace=1,scale=560:-2:flags=lanczos,unpremultiply=inplace=1,format=yuva420p";
await $`ffmpeg ${input} -vf ${clear} -c:v libwebp_anim -quality 60 -compression_level 6 -loop 0 ${app}/loading.webp`;
await $`ffmpeg ${input} -vf ${`${clear},select=eq(n\\,3)`} -frames:v 1 -c:v libwebp -quality 80 ${app}/loading-still.webp`;
await rm(dir, { recursive: true });
console.log(`${frames} frames, ${(frames / POSES).toFixed(1)}s`);
