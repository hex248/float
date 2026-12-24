import type { Span, Timing } from "./schema.ts";

const round = (value: number) => Number(value.toFixed(3));

// times are often a hair before the frame they mean, because of rounding
const TOLERANCE = 0.01;

export function frameAt(timing: Timing | null, time: number): number | null {
  if (timing?.starts) {
    const next = timing.starts.findIndex((start) => start > time + 1e-4);
    return next < 0 ? timing.starts.length - 1 : Math.max(next - 1, 0);
  }
  return timing?.fps ? Math.max(Math.floor(time * timing.fps + TOLERANCE), 0) : null;
}

export function frameStart(timing: Timing | null, frame: number): number | null {
  if (timing?.starts) return timing.starts[Math.min(Math.max(frame, 0), timing.starts.length - 1)] ?? null;
  return timing?.fps ? Math.max(frame, 0) / timing.fps : null;
}

// a time inside the same frame that is safe to seek to, as the very start can show the frame before
export function insideFrame(timing: Timing | null, time: number): number {
  const frame = frameAt(timing, time);
  const start = frame === null ? null : frameStart(timing, frame);
  if (frame === null || start === null) return time;
  if (timing?.fps) return start + 0.5 / timing.fps;
  const next = timing?.starts?.[frame + 1];
  return next === undefined ? start + 0.001 : (start + next) / 2;
}

function describeTime(time: number, timing: Timing | null): string {
  const frame = frameAt(timing, time);
  return `${round(time)}s${frame === null ? "" : ` (frame ${frame})`}`;
}

export function describeSpan({ start, end, clip }: Span, timing: Timing | null): string {
  const when =
    end === null
      ? `at ${describeTime(start, timing)}`
      : `from ${describeTime(start, timing)} to ${describeTime(end, timing)}`;
  return clip === null ? when : `${when} in clip ${JSON.stringify(clip)}`;
}

export function formatClock(seconds: number): string {
  const whole = Math.floor(seconds / 60);
  return `${whole}:${(seconds - whole * 60).toFixed(2).padStart(5, "0")}`;
}

// for the user, who does not need the frame numbers
export function summariseSpan({ start, end }: Span): string {
  return end === null ? formatClock(start) : `${formatClock(start)} to ${formatClock(end)}`;
}
