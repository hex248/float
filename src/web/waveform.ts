import { useEffect, useState } from "react";

const SAMPLE_RATE = 22_050;
const BLOCK = 64;

// the lowest and highest value of each short block, which is all that drawing needs
export type Waveform = { low: Float32Array; high: Float32Array };

async function loadWaveform(url: string): Promise<Waveform> {
  const response = await fetch(url);
  const audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(
    await response.arrayBuffer(),
  );
  const blocks = Math.ceil(audio.length / BLOCK);
  const low = new Float32Array(blocks);
  const high = new Float32Array(blocks);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    audio.getChannelData(channel).forEach((value, index) => {
      const block = Math.floor(index / BLOCK);
      if (value < (low[block] ?? 0)) low[block] = value;
      if (value > (high[block] ?? 0)) high[block] = value;
    });
  }
  return { low, high };
}

// stays null for videos without sound
export function useWaveform(url: string): Waveform | null {
  const [waveform, setWaveform] = useState<Waveform | null>(null);
  useEffect(() => {
    let isCurrent = true;
    loadWaveform(url).then(
      (loaded) => isCurrent && setWaveform(loaded),
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [url]);
  return waveform;
}

export function drawWaveform(
  canvas: HTMLCanvasElement,
  { low, high }: Waveform,
  range: { start: number; end: number },
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#8a8a8a";
  const toBlock = (x: number) =>
    ((range.start + (x / width) * (range.end - range.start)) * SAMPLE_RATE) / BLOCK;
  for (let x = 0; x < width; x++) {
    const from = Math.floor(toBlock(x));
    const to = Math.max(Math.ceil(toBlock(x + 1)), from + 1);
    let [bottom, top] = [0, 0];
    for (let block = from; block < to; block++) {
      bottom = Math.min(bottom, low[block] ?? 0);
      top = Math.max(top, high[block] ?? 0);
    }
    const y = ((1 - top) / 2) * height;
    context.fillRect(x, y, 1, Math.max(((top - bottom) / 2) * height, 1));
  }
}
