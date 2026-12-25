// trims and levels the chosen takes: bun site/scripts/voices.ts <folder of takes>
import { $ } from "bun";
import lines from "../voices/lines.json";

const LOUDNESS = -16;
const PEAK = -1.5;

const folder = process.argv[2];
if (!folder) throw new Error("usage: bun site/scripts/voices.ts <folder of takes>");
const trim = "silenceremove=start_periods=1:start_threshold=-40dB";
const ends = `${trim},areverse,${trim},afade=d=0.03,areverse,aresample=48000`;
for (const { id, take } of lines) {
  const out = `${import.meta.dir}/../voices/${id}.wav`;
  const input = `${folder}/${id}-${take}.wav`;
  const report = (
    await $`ffmpeg -hide_banner -i ${input} -af ${`${ends},apad=whole_dur=3,ebur128`} -f null -`.quiet()
  ).stderr;
  const loudness = Number(/I:\s+(-[\d.]+) LUFS\s+Threshold/.exec(report.toString())?.[1]);
  if (Number.isNaN(loudness)) throw new Error(`could not measure ${input}`);
  const limit = `alimiter=limit=${10 ** (PEAK / 20)}:level=0`;
  await $`ffmpeg -v error -y -i ${input} -af ${`${ends},volume=${LOUDNESS - loudness}dB,${limit}`} -ar 48000 -ac 1 ${out}`;
}
