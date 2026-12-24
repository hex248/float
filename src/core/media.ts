import { UserError } from "./errors.ts";
import { parseGif } from "./gif.ts";
import type { Timing } from "./schema.ts";

export type Media = {
  kind: "audio" | "video" | "gif";
  extension: "wav" | "mp3" | "ogg" | "flac" | "mp4" | "webm" | "gif";
  timing: Timing | null;
};

const PLAYABLE_MP4 = new Set(["avc1", "avc3", "vp09", "av01"]);
const PLAYABLE_WEBM = new Set(["V_VP8", "V_VP9", "V_AV1"]);

type Box = { type: string; start: number; end: number };

function readBoxes(bytes: Buffer, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let position = start;
  while (position + 8 <= end) {
    let size = bytes.readUInt32BE(position);
    let header = 8;
    if (size === 1 && position + 16 <= end) {
      size = Number(bytes.readBigUInt64BE(position + 8));
      header = 16;
    }
    if (size === 0) size = end - position;
    if (size < header) break;
    const type = bytes.toString("latin1", position + 4, position + 8);
    boxes.push({ type, start: position + header, end: Math.min(position + size, end) });
    position += size;
  }
  return boxes;
}

function findBox(bytes: Buffer, parent: Box, ...path: string[]): Box | undefined {
  return path.reduce<Box | undefined>(
    (box, type) => box && readBoxes(bytes, box.start, box.end).find((child) => child.type === type),
    parent,
  );
}

// null when frames last different times, as a frame number would then point at the wrong moment
function readMp4Rate(bytes: Buffer, media: Box): number | null {
  const header = findBox(bytes, media, "mdhd");
  const table = findBox(bytes, media, "minf", "stbl", "stts");
  if (!header || !table) return null;
  const timescale = bytes.readUInt32BE(header.start + (bytes[header.start] === 1 ? 20 : 12));
  const count = bytes.readUInt32BE(table.start + 4);
  const samples = new Map<number, number>();
  let total = 0;
  for (let entry = 0; entry < count && table.start + 16 + entry * 8 <= table.end; entry++) {
    const amount = bytes.readUInt32BE(table.start + 8 + entry * 8);
    const length = bytes.readUInt32BE(table.start + 12 + entry * 8);
    samples.set(length, (samples.get(length) ?? 0) + amount);
    total += amount;
  }
  const [length = 0, amount = 0] = [...samples].sort((a, b) => b[1] - a[1])[0] ?? [];
  // the last frame is often a different length
  return length > 0 && total - amount <= 1 ? timescale / length : null;
}

function readMp4(bytes: Buffer, path: string): Media {
  const file = { type: "file", start: 0, end: bytes.length };
  const movie = findBox(bytes, file, "moov");
  const tracks = movie ? readBoxes(bytes, movie.start, movie.end).filter(({ type }) => type === "trak") : [];
  for (const track of tracks) {
    const media = findBox(bytes, track, "mdia");
    const handler = media && findBox(bytes, media, "hdlr");
    if (!handler || bytes.toString("latin1", handler.start + 8, handler.start + 12) !== "vide") continue;
    const description = findBox(bytes, media, "minf", "stbl", "stsd");
    const codec = description && bytes.toString("latin1", description.start + 12, description.start + 16);
    if (!codec || !PLAYABLE_MP4.has(codec)) {
      throw new UserError(
        `${path} uses the codec "${codec}", which browsers may not play. Encode it as H.264.`,
      );
    }
    return { kind: "video", extension: "mp4", timing: { fps: readMp4Rate(bytes, media), starts: null } };
  }
  throw new UserError(`${path} has no video in it. Audio can be WAV, MP3, OGG or FLAC.`);
}

const SEGMENT = 0x18538067;
const TRACKS = 0x1654ae6b;
const TRACK = 0xae;
const TRACK_CODEC = 0x86;
const TRACK_FRAME_NANOSECONDS = 0x23e383;

type Element = { id: number; start: number; end: number };

function* readElements(bytes: Buffer, start: number, end: number): Generator<Element> {
  let position = start;
  const readNumber = (keepsMarker: boolean): number => {
    const lead = bytes[position] ?? 0;
    const length = Math.clz32(lead) - 23;
    if (lead === 0 || position + length > end) return Number.NaN;
    let value = keepsMarker ? lead : lead & (0xff >> length);
    let isUnknown = (lead | (0xff << (8 - length))) === (0xff | (0xff << (8 - length)));
    for (let index = 1; index < length; index++) {
      const byte = bytes[position + index] ?? 0;
      value = value * 256 + byte;
      isUnknown &&= byte === 0xff;
    }
    position += length;
    return !keepsMarker && isUnknown ? Number.POSITIVE_INFINITY : value;
  };
  while (position < end) {
    const id = readNumber(true);
    const size = readNumber(false);
    if (Number.isNaN(id) || Number.isNaN(size)) return;
    const element = { id, start: position, end: Math.min(position + size, end) };
    yield element;
    position = element.end;
  }
}

function findElement(bytes: Buffer, { start, end }: Element, id: number): Element | undefined {
  for (const element of readElements(bytes, start, end)) if (element.id === id) return element;
}

function readWebm(bytes: Buffer, path: string): Media {
  const segment = findElement(bytes, { id: 0, start: 0, end: bytes.length }, SEGMENT);
  const tracks = segment && findElement(bytes, segment, TRACKS);
  for (const track of tracks ? readElements(bytes, tracks.start, tracks.end) : []) {
    const codec = track.id === TRACK ? findElement(bytes, track, TRACK_CODEC) : undefined;
    const name = codec && bytes.toString("latin1", codec.start, codec.end).replace(/\0+$/, "");
    if (!name?.startsWith("V_")) continue;
    if (!PLAYABLE_WEBM.has(name)) {
      throw new UserError(`${path} uses the codec "${name}", which browsers may not play. Encode it as VP9.`);
    }
    const length = findElement(bytes, track, TRACK_FRAME_NANOSECONDS);
    const nanoseconds = length ? bytes.readUIntBE(length.start, Math.min(length.end - length.start, 6)) : 0;
    // stored in whole nanoseconds, so 30 fps comes out as 30.0000003
    const fps = nanoseconds > 0 ? Number((1e9 / nanoseconds).toFixed(4)) : null;
    return { kind: "video", extension: "webm", timing: { fps, starts: null } };
  }
  throw new UserError(`${path} has no video in it. Audio can be WAV, MP3, OGG or FLAC.`);
}

function readGif(bytes: Buffer, path: string): Media {
  try {
    const { frames } = parseGif(bytes);
    if (frames.length === 0) throw new Error("no frames");
    return { kind: "gif", extension: "gif", timing: { fps: null, starts: frames.map(({ start }) => start) } };
  } catch {
    throw new UserError(`${path} is not a valid GIF`);
  }
}

// identified by content. null if it is none of these
export function readMedia(bytes: Buffer, path: string): Media | null {
  const has = (text: string, offset = 0) => bytes.toString("latin1", offset, offset + text.length) === text;
  const audio = (extension: Media["extension"]): Media => ({ kind: "audio", extension, timing: null });
  if (has("GIF87a") || has("GIF89a")) return readGif(bytes, path);
  if (has("ftyp", 4)) return readMp4(bytes, path);
  if (bytes.length > 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) return readWebm(bytes, path);
  if (has("RIFF") && has("WAVE", 8)) return audio("wav");
  if (has("fLaC")) return audio("flac");
  if (has("OggS")) return audio("ogg");
  const isMpegFrame = bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe6) === 0xe2;
  return has("ID3") || isMpegFrame ? audio("mp3") : null;
}
