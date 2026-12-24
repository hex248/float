export type GifFrame = {
  start: number;
  duration: number;
  x: number;
  y: number;
  width: number;
  height: number;
  palette: Uint8Array;
  transparent: number | null;
  // what happens to this frame's area before the next one is drawn
  disposal: "keep" | "clear" | "restore";
  isInterlaced: boolean;
  // where its compressed pixels begin
  data: number;
};
export type Gif = { width: number; height: number; duration: number; frames: GifFrame[] };

const EXTENSION = 0x21;
const IMAGE = 0x2c;
const GRAPHIC_CONTROL = 0xf9;
const MAX_CODES = 4096;

// decoded here because browsers only offer their own decoder on https and localhost
export function parseGif(bytes: Uint8Array): Gif {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  const flags = view.getUint8(10);
  let position = 13;
  const readPalette = (packed: number): Uint8Array | null => {
    if (!(packed & 0x80)) return null;
    const length = 3 * 2 ** ((packed & 7) + 1);
    position += length;
    return bytes.subarray(position - length, position);
  };
  const skipBlocks = () => {
    while (view.getUint8(position) !== 0) position += view.getUint8(position) + 1;
    position += 1;
  };
  const shared = readPalette(flags);

  const frames: GifFrame[] = [];
  let duration = 0;
  let control = { delay: 0, transparent: null as number | null, disposal: "keep" as GifFrame["disposal"] };
  // files are often cut short, which every viewer accepts
  while (position < bytes.length) {
    const block = view.getUint8(position++);
    if (block === EXTENSION) {
      if (view.getUint8(position++) === GRAPHIC_CONTROL) {
        const packed = view.getUint8(position + 1);
        const method = (packed >> 2) & 7;
        control = {
          delay: view.getUint16(position + 2, true),
          transparent: packed & 1 ? view.getUint8(position + 4) : null,
          disposal: method === 2 ? "clear" : method === 3 ? "restore" : "keep",
        };
      }
      skipBlocks();
    } else if (block === IMAGE) {
      const [x, y] = [view.getUint16(position, true), view.getUint16(position + 2, true)];
      const size = { width: view.getUint16(position + 4, true), height: view.getUint16(position + 6, true) };
      const packed = view.getUint8(position + 8);
      position += 9;
      const palette = readPalette(packed) ?? shared ?? new Uint8Array(768);
      const { delay, transparent, disposal } = control;
      // browsers slow down frames that ask for 0 or 1 hundredths of a second
      const seconds = (delay <= 1 ? 10 : delay) / 100;
      const isInterlaced = (packed & 0x40) !== 0;
      const placed = { x, y, ...size, palette, transparent, disposal, isInterlaced };
      frames.push({ start: duration, duration: seconds, ...placed, data: position });
      duration += seconds;
      control = { delay: 0, transparent: null, disposal: "keep" };
      position += 1;
      skipBlocks();
    } else break;
  }
  return { width, height, duration, frames };
}

// the palette index of every pixel in the frame's own area
export function decodeFrame(bytes: Uint8Array, frame: GifFrame): Uint8Array {
  const { width, height, isInterlaced } = frame;
  const pixels = new Uint8Array(width * height);
  let position = frame.data;
  const minimum = bytes[position++] ?? 2;
  const clear = 1 << minimum;
  const prefix = new Uint16Array(MAX_CODES);
  const suffix = new Uint8Array(MAX_CODES);
  const stack = new Uint8Array(MAX_CODES + 1);
  for (let code = 0; code < clear; code++) suffix[code] = code;

  let size = minimum + 1;
  let next = clear + 2;
  let previous = -1;
  let first = 0;
  let buffer = 0;
  let bits = 0;
  let written = 0;
  let left = bytes[position++] ?? 0;
  while (written < pixels.length && left > 0) {
    buffer |= (bytes[position++] ?? 0) << bits;
    bits += 8;
    left -= 1;
    if (left === 0) left = bytes[position++] ?? 0;
    while (bits >= size && written < pixels.length) {
      const code = buffer & ((1 << size) - 1);
      buffer >>= size;
      bits -= size;
      if (code === clear) {
        size = minimum + 1;
        next = clear + 2;
        previous = -1;
        continue;
      }
      if (code === clear + 1 || code > next || (code === next && previous < 0)) return pixels;
      let depth = 0;
      let current = code;
      if (code === next) {
        stack[depth++] = first;
        current = previous;
      }
      while (current >= clear) {
        stack[depth++] = suffix[current] ?? 0;
        current = prefix[current] ?? 0;
      }
      first = suffix[current] ?? 0;
      stack[depth++] = first;
      while (depth > 0 && written < pixels.length) pixels[written++] = stack[--depth] ?? 0;
      if (previous >= 0 && next < MAX_CODES) {
        prefix[next] = previous;
        suffix[next] = first;
        next += 1;
        if (next === 1 << size && size < 12) size += 1;
      }
      previous = code;
    }
  }
  if (!isInterlaced) return pixels;

  const ordered = new Uint8Array(pixels.length);
  let row = 0;
  for (const [start, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ] as const) {
    for (let y = start; y < height; y += step) {
      ordered.set(pixels.subarray(row * width, (row + 1) * width), y * width);
      row += 1;
    }
  }
  return ordered;
}
