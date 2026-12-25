// cuts the highlight video from the demo recordings: bun site/scripts/highlight.ts <folder of recordings>
import { rmSync } from "node:fs";
import { $ } from "bun";

const folder = process.argv[2];
if (!folder) throw new Error("usage: bun site/scripts/highlight.ts <folder of recordings>");

const FPS = 30;
const VOICES = `${import.meta.dir}/../voices`;
// written to be as long as the video, so a cut that changes its length needs a new bpm there
const MUSIC = `${import.meta.dir}/../music/grand_waltz.flac`;
const OUT = `${import.meta.dir}/../public`;

type Cut = {
  from: string;
  start: number;
  end: number;
  speed: number;
  caption?: string;
  // a comment is read out while it is typed, so that part lasts as long as the voice does
  typed?: { voice: string; start: number; end: number };
};
const [loop, models, shaders, media] = [
  "1-full-loop.mp4",
  "2-models-and-animation.mp4",
  "3-shaders.mp4",
  "4-video-and-sound.mp4",
] as const;
const CUTS: Cut[] = [
  { from: loop, start: 0.4, end: 3.6, speed: 1.8 },
  { from: loop, start: 9.05, end: 11.75, speed: 1.3, typed: { voice: "backflip", start: 9.63, end: 11.3 } },
  {
    ...{ from: loop, start: 12.75, end: 15.2, speed: 1.4, caption: "Click the spot you mean" },
    typed: { voice: "pink", start: 13.72, end: 14.7 },
  },
  { from: models, start: 16.6, end: 19.75, speed: 1.6, typed: { voice: "shiny", start: 18.52, end: 19.15 } },
  { from: models, start: 21.2, end: 22.9, speed: 1 },
  { from: shaders, start: 8.4, end: 12.3, speed: 2, caption: "Tune shaders and colours" },
  { from: media, start: 15.2, end: 19.15, speed: 1.6, typed: { voice: "clump", start: 17.38, end: 18.62 } },
  { from: media, start: 30.1, end: 31.4, speed: 1.3 },
  { from: media, start: 38.5, end: 40.6, speed: 1.3, typed: { voice: "harsh", start: 38.95, end: 40.05 } },
  { from: loop, start: 39.6, end: 43, speed: 1.7 },
  { from: loop, start: 57.3, end: 60, speed: 1.2 },
  { from: loop, start: 67, end: 69.6, speed: 1.5 },
];

type Part = { from: string; start: number; end: number; frames: number; caption?: string };
const parts: Part[] = [];
const voices: { file: string; frame: number }[] = [];
for (const { from, start, end, speed, caption, typed } of CUTS) {
  const add = (a: number, b: number, seconds: number) =>
    parts.push({ from, start: a, end: b, frames: Math.max(Math.round(seconds * FPS), 1), caption });
  if (!typed) {
    add(start, end, (end - start) / speed);
    continue;
  }
  const file = `${VOICES}/${typed.voice}.wav`;
  const length = Number(await $`ffprobe -v error -show_entries format=duration -of csv=p=0 ${file}`.text());
  add(start, typed.start, (typed.start - start) / speed);
  voices.push({ file, frame: parts.reduce((sum, part) => sum + part.frames, 0) });
  add(typed.start, typed.end, length);
  add(typed.end, end, (end - typed.end) / speed);
}

const inputs = parts.flatMap(({ from, start, end }) => [
  "-ss",
  `${start}`,
  "-to",
  `${end}`,
  "-i",
  `${folder}/${from}`,
]);
const filters = parts.map(({ start, end, frames }, i) => {
  const stretch = frames / FPS / (end - start);
  const exact = `tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${frames},setpts=PTS-STARTPTS`;
  return `[${i}:v]setpts=(PTS-STARTPTS)*${stretch.toFixed(5)},fps=${FPS},scale=1600:900:flags=lanczos,${exact},settb=AVTB[v${i}]`;
});

// some captions only made sense after the one before, so a wider one goes over them
const scratch = (await $`mktemp -d`.text()).trim();
const labels: string[] = [];
const streams: string[] = [];
for (const [i, { caption }] of parts.entries()) {
  streams.push(caption ? `[c${i}]` : `[v${i}]`);
  if (!caption) continue;
  const text = `${scratch}/${i}.png`;
  const font = ["-font", "Inter-SemiBold", "-pointsize", "19.5"];
  const width = Number(await $`magick ${font} label:${caption} -format %w info:`.text()) + 36;
  const pill = `roundrectangle 0,0 ${width - 1},37 9,9`;
  await $`magick -size ${width}x38 xc:none -fill ${"#ffd60a"} -draw ${pill} -fill ${"#111111"} ${font} -gravity center -annotate 0 ${caption} ${text}`;
  filters.push(`[v${i}][${parts.length + labels.length / 2}:v]overlay=(W-w)/2:7[c${i}]`);
  labels.push("-i", text);
}
filters.push(`${streams.join("")}concat=n=${parts.length}:v=1:a=0,format=yuv420p[v]`);

const firstVoice = parts.length + labels.length / 2;
voices.forEach(({ frame }, i) => {
  const delay = Math.round((frame / FPS) * 1000);
  filters.push(
    `[${firstVoice + i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${delay}:all=1[a${i}]`,
  );
});
const total = parts.reduce((sum, part) => sum + part.frames, 0) / FPS;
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

const spoken = voices.flatMap(({ file }) => ["-i", file]);
await $`ffmpeg -v error -y ${inputs} ${labels} ${spoken} -i ${MUSIC} -filter_complex ${filters.join(";")} -map [v] -map [a] -c:v libx264 -preset veryslow -crf 24 -c:a aac -b:a 128k -movflags +faststart ${OUT}/highlight.mp4`;
await $`ffmpeg -v error -y -ss 6 -i ${OUT}/highlight.mp4 -frames:v 1 -q:v 4 ${OUT}/poster.jpg`;
rmSync(scratch, { recursive: true });
console.log(
  `${total.toFixed(1)}s, voices at ${voices.map(({ frame }) => (frame / FPS).toFixed(2)).join(", ")}`,
);
