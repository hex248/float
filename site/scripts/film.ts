// what the recording says and the cut reads
export type Cut = {
  // in seconds of the recording
  start: number;
  end: number;
  speed: number;
  // empty for none
  caption: string;
  // a comment is read out while it is typed, so that part lasts as long as the voice does
  typed?: { voice: string; start: number; end: number };
};

export const VOICES = `${import.meta.dir}/../voices`;

export const lengthOf = async (file: string): Promise<number> =>
  Number(await Bun.$`ffprobe -v error -show_entries format=duration -of csv=p=0 ${file}`.text());

export const GPU = ["--use-angle=gl-egl", "--ignore-gpu-blocklist", "--enable-gpu"];
export const CHROMIUM = process.env.CHROMIUM ?? "/usr/bin/chromium";
