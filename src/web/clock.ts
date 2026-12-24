import type { Item } from "../core/schema.ts";

// stages that share a clock show the same moment without having to talk to each other
export type Clock = { isPlaying: boolean; at: number; since: number; speed: number };
export type Bounds = { start: number; end: number };

export const startClock = (at = 0, speed = 1): Clock => ({
  isPlaying: true,
  at,
  since: performance.now(),
  speed,
});
export const stopClock = (at: number, speed = 1): Clock => ({ isPlaying: false, at, since: 0, speed });

export const readClock = ({ isPlaying, at, since, speed }: Clock): number =>
  isPlaying ? at + ((performance.now() - since) / 1000) * speed : at;

export type Playback = {
  clock: Clock;
  loops: boolean;
  // how long the item under review lasts, which a previous version beside it follows. null until it has loaded
  length: number | null;
  // which animation of a model plays. null is the first one, and REST_POSE is none
  clip: string | null;
  // two versions side by side would be unintelligible if both could be heard
  heard: "current" | "previous" | "none";
};
export const REST_POSE = "";

export function createPlayback(kind: Item["kind"]): Playback {
  // sound should never start by itself
  const isQuiet = kind === "gif" || kind === "model";
  return {
    clock: isQuiet ? startClock() : stopClock(0),
    loops: isQuiet,
    length: null,
    clip: null,
    heard: "current",
  };
}

// the clock counts on forever, and this folds it into what is being played
export function foldTime(time: number, { start, end }: Bounds, loops: boolean): number {
  if (time <= end || end <= start) return time;
  return loops ? start + ((time - start) % (end - start)) : end;
}
