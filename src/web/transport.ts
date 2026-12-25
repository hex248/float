import { type RefObject, useEffect, useRef } from "react";
import type { Span, Timing } from "../core/schema.ts";
import { frameAt, frameStart, insideFrame } from "../core/timing.ts";
import { type Bounds, foldTime, type Playback, readClock, startClock, stopClock } from "./clock.ts";

export type OnPlayback = (change: (playback: Playback) => Playback) => void;

type TransportOptions = {
  playback: Playback;
  onPlayback: OnPlayback;
  duration: number | null;
  timing: Timing | null;
  // the range being commented on, which is then all that plays
  range: Span | null;
  // the item under review leads, and a previous version beside it follows
  isLeader: boolean;
  // knows best what is on screen while it plays
  media?: RefObject<HTMLMediaElement | null>;
};

export type Transport = ReturnType<typeof useTransport>;

const DEFAULT_STEP = 1 / 30;

// calls back once after every render, and for each frame while playing
export function useFrames(callback: () => void, isPlaying: boolean): void {
  const latest = useRef(callback);
  latest.current = callback;
  useEffect(() => latest.current());
  useEffect(() => {
    if (!isPlaying) return;
    let frame = requestAnimationFrame(function tick() {
      latest.current();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [isPlaying]);
}

export function useTransport(options: TransportOptions) {
  const { playback, onPlayback, duration, timing, range, isLeader, media } = options;
  const { clock, loops } = playback;
  const length = playback.length ?? duration ?? Number.POSITIVE_INFINITY;
  const bounds: Bounds =
    range?.end != null && range.end <= length + 0.01
      ? { start: range.start, end: range.end }
      : { start: 0, end: length };

  // half a frame before the end is still inside the last frame
  const last = (end: number) => Math.max(end - (timing?.fps ? 0.5 / timing.fps : 0.001), 0);
  const settle = (time: number) => {
    const inside = Math.max(time, 0);
    return Number.isFinite(length) ? insideFrame(timing, Math.min(inside, last(length))) : inside;
  };

  const scheduled = () => foldTime(readClock(clock), bounds, loops);
  function now(): number {
    const element = media?.current;
    if (clock.isPlaying && element && !element.paused && !element.seeking) return element.currentTime;
    return scheduled();
  }

  const setClock = (change: (speed: number) => Playback["clock"]) =>
    onPlayback((latest) => ({ ...latest, clock: change(latest.clock.speed) }));
  const pauseAt = (time: number) => {
    media?.current?.pause();
    setClock((speed) => stopClock(settle(time), speed));
  };
  const pause = () => pauseAt(now());
  // without rounding, for a moment that is already on screen
  const seekPaused = (time: number) => setClock((speed) => stopClock(time, speed));
  function play() {
    const time = now();
    const isOutside = time < bounds.start || time >= last(bounds.end) - 0.001;
    setClock((speed) => startClock(isOutside ? bounds.start : time, speed));
  }
  const seek = (time: number) =>
    setClock((speed) => (clock.isPlaying ? startClock(settle(time), speed) : stopClock(settle(time), speed)));
  function step(direction: 1 | -1) {
    const time = now();
    const frame = frameAt(timing, time);
    const start = frame === null ? null : frameStart(timing, frame + direction);
    pauseAt(start === null ? time + direction * DEFAULT_STEP : start + 0.0001);
  }
  const setSpeed = (speed: number) => {
    const time = now();
    setClock(() => (clock.isPlaying ? startClock(time, speed) : stopClock(time, speed)));
  };
  // playing media starts a little late, so the clock is set by it rather than the other way round
  const follow = (time: number) =>
    setClock((speed) => (clock.isPlaying ? startClock(time, speed) : stopClock(time, speed)));

  // biome-ignore lint/correctness/useExhaustiveDependencies: onPlayback is new on every render
  useEffect(() => {
    if (isLeader) onPlayback((latest) => ({ ...latest, length: duration }));
  }, [isLeader, duration]);

  useFrames(
    () => {
      if (isLeader && clock.isPlaying && !loops && readClock(clock) >= bounds.end) pauseAt(bounds.end);
    },
    isLeader && clock.isPlaying && !loops,
  );

  return {
    ...{ playback, onPlayback, duration, timing, isLeader, bounds },
    ...{ now, scheduled, play, pause, seek, seekPaused, step, setSpeed, follow },
    toggle: clock.isPlaying ? pause : play,
  };
}

// recordings made in a browser do not say how long they are until their end has been looked for
export function readDuration(element: HTMLMediaElement): number | null {
  if (Number.isFinite(element.duration)) return element.duration;
  element.currentTime = Number.MAX_SAFE_INTEGER;
  return null;
}

const MAX_DRIFT = 0.25;

// keeps an audio or video element in step with the clock
export function useMediaSync(media: RefObject<HTMLMediaElement | null>, transport: Transport): void {
  const { playback, duration, isLeader } = transport;
  const { clock } = playback;
  const latest = useRef(transport);
  latest.current = transport;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the media can only be moved once it has a duration
  useEffect(() => {
    const element = media.current;
    if (!element || duration === null) return;
    element.playbackRate = clock.speed;
    const target = Math.min(latest.current.scheduled(), duration);
    if (!clock.isPlaying) {
      element.pause();
      if (Math.abs(element.currentTime - target) > 0.0005) element.currentTime = target;
      return;
    }
    if (Math.abs(element.currentTime - target) > 0.05) element.currentTime = target;
    // refused until the user has clicked something
    element.play().catch((error) => {
      if (error instanceof DOMException && error.name === "NotAllowedError") latest.current.pause();
    });
    const onPlaying = () => {
      if (isLeader) latest.current.follow(element.currentTime);
    };
    element.addEventListener("playing", onPlaying);
    return () => element.removeEventListener("playing", onPlaying);
  }, [clock, duration, isLeader]);

  useFrames(() => {
    const element = media.current;
    if (!element || !clock.isPlaying || element.seeking || duration === null) return;
    const target = latest.current.scheduled();
    if (target >= duration) return;
    const drift = element.currentTime - target;
    // the end of a short range is too close to its start to count as drift
    const { start, end } = latest.current.bounds;
    if (isLeader && playback.loops && end < duration && element.currentTime >= end) {
      element.currentTime = start;
      latest.current.follow(start);
    } else if (Math.abs(drift) > MAX_DRIFT) {
      element.currentTime = target;
      if (element.paused) element.play().catch(() => {});
    } else if (!isLeader) element.playbackRate = clock.speed * (1 - drift);
  }, clock.isPlaying);
}
