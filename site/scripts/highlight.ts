// cuts the highlight video from a recording: bun site/scripts/highlight.ts <folder given to record.ts>
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { chromium } from "playwright-core";
import { POSES } from "../../src/clay/piece.ts";
import filmPage from "./film.html";
import { CHROMIUM, type Cut, GPU, lengthOf, VOICES } from "./film.ts";
import type { Film } from "./film-page.ts";

const folder = process.argv[2];
if (!folder) throw new Error("usage: bun site/scripts/highlight.ts <folder given to record.ts>");
const cuts: Cut[] = await Bun.file(`${folder}/cuts.json`).json();

const FPS = 30;
const MUSIC = `${import.meta.dir}/../music/grand_waltz.flac`;
const OUT = `${import.meta.dir}/../public`;
// the last note is still ringing after 24 bars
const LENGTH = Math.round(((24 * 3 * 60) / 139.956803) * FPS);
const CAPTION = { unit: 45, middle: 40 };

type Part = { start: number; end: number; seconds: number; voice?: string };
const scenes = await Promise.all(
  cuts.map(async ({ start, end, speed, caption, typed }) => {
    const plain = (from: number, to: number): Part => ({
      start: from,
      end: to,
      seconds: (to - from) / speed,
    });
    if (!typed) return { caption, parts: [plain(start, end)] };
    const voice = `${VOICES}/${typed.voice}.wav`;
    const spoken: Part = { start: typed.start, end: typed.end, seconds: await lengthOf(voice), voice };
    return { caption, parts: [plain(start, typed.start), spoken, plain(typed.end, end)] };
  }),
);
// everything but the voices is sped up by the same amount, so that it ends with the music
const all = scenes.flatMap(({ parts }) => parts);
const sum = (parts: Part[]) => parts.reduce((total, { seconds }) => total + seconds, 0);
const spoken = sum(all.filter(({ voice }) => voice));
const squeeze = (LENGTH / FPS - spoken) / (sum(all) - spoken);

const inputs: string[] = [];
const filters: string[] = [];
const voices: { file: string; frame: number }[] = [];
const captions: { text: string; from: number; to: number }[] = [];
let elapsed = 0;
let frame = 0;
for (const { caption, parts } of scenes) {
  const from = frame;
  for (const { start, end, seconds, voice } of parts) {
    if (voice) voices.push({ file: voice, frame });
    elapsed += voice ? seconds : seconds * squeeze;
    // rounded from the start of the video, so that no error builds up
    const frames = Math.round(elapsed * FPS) - frame;
    const i = inputs.length / 6;
    inputs.push("-ss", `${start}`, "-to", `${end}`, "-i", `${folder}/take.mp4`);
    const stretch = frames / FPS / (end - start);
    const exact = `tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${frames},setpts=PTS-STARTPTS`;
    filters.push(
      `[${i}:v]setpts=(PTS-STARTPTS)*${stretch.toFixed(5)},fps=${FPS},scale=1600:900:flags=lanczos,${exact},settb=AVTB[v${i}]`,
    );
    frame += frames;
  }
  if (caption) captions.push({ text: caption, from, to: frame });
}
filters.push(`${all.map((_, i) => `[v${i}]`).join("")}concat=n=${all.length}:v=1:a=0[bare]`);

const scratch = await mkdtemp(join(tmpdir(), "float-highlight-"));
const server = Bun.serve({ port: 0, routes: { "/": filmPage } });
const browser = await chromium.launch({ executablePath: CHROMIUM, args: GPU });
const page = await browser.newPage();
await page.goto(server.url.href);
await page.waitForFunction(() => "film" in window);
const labels: string[] = [];
let picture = "bare";
for (const [i, { text, from, to }] of captions.entries()) {
  const { height, poses } = await page.evaluate(
    ([label, unit]) => (window as unknown as { film: Film }).film.caption(label, unit),
    [text, CAPTION.unit] as const,
  );
  await Promise.all(
    poses.map((png, pose) => Bun.write(join(scratch, `${i}-${pose}.png`), Buffer.from(png, "base64"))),
  );
  labels.push("-framerate", `${POSES}`, "-i", join(scratch, `${i}-%d.png`));
  const shown = `enable='between(n,${from},${to - 1})'`;
  filters.push(`[${all.length + i}:v]setpts=PTS+${from / FPS}/TB[label${i}]`);
  filters.push(
    `[${picture}][label${i}]overlay=(W-w)/2:${CAPTION.middle}-${height / 2}:eof_action=repeat:${shown}[c${i}]`,
  );
  picture = `c${i}`;
}
await browser.close();
await server.stop(true);
filters.push(`[${picture}]format=yuv420p[v]`);

const firstVoice = all.length + captions.length;
voices.forEach(({ frame: at }, i) => {
  const delay = Math.round((at / FPS) * 1000);
  filters.push(
    `[${firstVoice + i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${delay}:all=1[a${i}]`,
  );
});
const total = LENGTH / FPS;
const mixed = voices.map((_, i) => `[a${i}]`).join("");
filters.push(
  `${mixed}amix=inputs=${voices.length}:normalize=0,apad=whole_dur=${total},atrim=end=${total},asplit[voices][key]`,
);
filters.push(
  `[${firstVoice + voices.length}:a]aresample=48000,volume=-1dB,apad=whole_dur=${total},atrim=end=${total}[music]`,
);
// the music dips while a voice speaks
filters.push("[music][key]sidechaincompress=threshold=0.02:ratio=3:attack=40:release=350[bed]");
filters.push("[voices][bed]amix=inputs=2:normalize=0,alimiter=limit=0.84:level=0[a]");

const speech = voices.flatMap(({ file }) => ["-i", file]);
await $`ffmpeg -v error -y ${inputs} ${labels} ${speech} -i ${MUSIC} -filter_complex ${filters.join(";")} -map [v] -map [a] -c:v libx264 -preset veryslow -crf 24 -c:a aac -b:a 128k -movflags +faststart ${OUT}/highlight.mp4`;
await $`ffmpeg -v error -y -ss 6 -i ${OUT}/highlight.mp4 -frames:v 1 -q:v 4 ${OUT}/poster.jpg`;
await rm(scratch, { recursive: true });
console.log(
  `${total.toFixed(1)}s, the rest sped up ${(1 / squeeze).toFixed(2)} times, voices at ${voices.map(({ frame: at }) => (at / FPS).toFixed(2)).join(", ")}`,
);
