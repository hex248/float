import {
  MessageSquarePlus,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Span } from "../core/schema.ts";
import { formatClock, frameAt, frameStart } from "../core/timing.ts";
import { shortLabel } from "./pin.tsx";
import { isTyping } from "./toolbar.tsx";
import { type Transport, useFrames } from "./transport.ts";
import { IconButton } from "./ui.tsx";
import { drawWaveform, type Waveform } from "./waveform.ts";

const SPEEDS = [0.1, 0.25, 0.5, 1, 1.5, 2];
const MIN_DRAG = 4;
const GRAB_DISTANCE = 7;
const MIN_WINDOW = 0.05;

export type TimedMark = { key: string; label: string; span: Span };

type TimelineProps = {
  transport: Transport;
  marks: TimedMark[];
  activeKey: string | null;
  onSelect: (key: string) => void;
  // without this, it only plays
  onSpan?: (span: Pick<Span, "start" | "end">) => void;
  pending: Span | null;
  waveform?: Waveform | null;
  // left out when there is nothing to hear
  sound?: { isHeard: boolean; onToggle: () => void };
  isTall?: boolean;
  lead?: ReactNode;
};

export function Timeline(props: TimelineProps) {
  const { transport, marks, activeKey, onSpan, pending, waveform, sound, isTall = false } = props;
  const { playback, onPlayback, timing, isLeader } = transport;
  const duration = transport.duration ?? 0;
  const { clock } = playback;
  const track = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  // null shows all of it
  const [zoomed, setZoomed] = useState<{ start: number; end: number } | null>(null);
  const shown = zoomed ?? { start: 0, end: Math.max(duration, 0.001) };
  const [dragged, setDragged] = useState<{ from: number; to: number } | null>(null);
  const grab = useRef<{ x: number; time: number; isScrubbing: boolean } | null>(null);

  const toPercent = (time: number) => ((time - shown.start) / (shown.end - shown.start)) * 100;

  useFrames(() => {
    const time = Math.min(transport.now(), duration);
    if (playhead.current) {
      const percent = toPercent(time);
      playhead.current.style.left = `${percent}%`;
      playhead.current.style.visibility = percent >= 0 && percent <= 100 ? "visible" : "hidden";
    }
    if (readout.current) {
      const frame = frameAt(timing, time);
      const suffix = frame === null ? "" : `, frame ${frame}`;
      readout.current.textContent = `${formatClock(time)}${suffix} / ${formatClock(duration)}`;
    }
  }, clock.isPlaying);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || !waveform) return;
    const draw = () => {
      element.width = Math.max(Math.round(element.clientWidth * devicePixelRatio), 1);
      element.height = Math.max(Math.round(element.clientHeight * devicePixelRatio), 1);
      drawWaveform(element, waveform, { start: shown.start, end: shown.end });
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [waveform, shown.start, shown.end]);

  const hasTrack = duration > 0;
  const latestZoom = useRef((_event: WheelEvent) => {});
  latestZoom.current = (event) => {
    const box = track.current?.getBoundingClientRect();
    if (!box) return;
    event.preventDefault();
    const length = shown.end - shown.start;
    const isSideways = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const amount = isSideways ? event.deltaX || event.deltaY : event.deltaY;
    const pointer = (event.clientX - box.left) / box.width;
    const next = isSideways
      ? length
      : Math.min(Math.max(length * Math.exp(amount * 0.0015), Math.min(MIN_WINDOW, duration)), duration);
    const moved = isSideways
      ? shown.start + (amount / box.width) * length
      : shown.start + pointer * (length - next);
    const start = Math.min(Math.max(moved, 0), duration - next);
    setZoomed(next >= duration ? null : { start, end: start + next });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the track only exists once there is a duration
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    // react's wheel listener is passive, which would let the page scroll too
    const onWheel = (event: WheelEvent) => latestZoom.current(event);
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [hasTrack]);

  // ranges start and end exactly on frames
  function toSpan(from: number, to: number): Pick<Span, "start" | "end"> {
    const snap = (time: number) => {
      const inside = Math.min(Math.max(time, 0), duration);
      const frame = frameAt(timing, inside);
      return (frame === null ? null : frameStart(timing, frame)) ?? inside;
    };
    const [start, end] = [snap(Math.min(from, to)), snap(Math.max(from, to))];
    return { start, end: end > start ? end : null };
  }

  const markMoment = () => {
    const time = transport.now();
    transport.pause();
    onSpan?.(toSpan(time, time));
  };

  const onKey = useRef((_event: KeyboardEvent) => {});
  onKey.current = (event) => {
    if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const { target } = event;
    // someone using the keyboard to move between buttons expects space to press them
    if (event.key === " " && target instanceof HTMLElement && target.matches("button:focus-visible, summary"))
      return;
    const actions: Record<string, () => void> = {
      " ": transport.toggle,
      ",": () => transport.step(-1),
      ".": () => transport.step(1),
      ...(onSpan && {
        m: markMoment,
        i: () => {
          const time = transport.now();
          onSpan(toSpan(time, Math.max(pending?.end ?? duration, time)));
        },
        o: () => onSpan(toSpan(Math.min(pending?.start ?? 0, transport.now()), transport.now())),
      }),
    };
    const action = actions[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    action();
  };
  useEffect(() => {
    if (!isLeader || !hasTrack) return;
    const listener = (event: KeyboardEvent) => onKey.current(event);
    addEventListener("keydown", listener);
    return () => removeEventListener("keydown", listener);
  }, [isLeader, hasTrack]);

  function toTime(event: PointerEvent): number {
    const box = track.current?.getBoundingClientRect();
    if (!box) return 0;
    const ratio = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
    return shown.start + ratio * (shown.end - shown.start);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const head = playhead.current?.getBoundingClientRect();
    const isOnHead =
      head && Math.abs(head.left + head.width / 2 - event.clientX) < GRAB_DISTANCE && !clock.isPlaying;
    const isScrubbing = !onSpan || isOnHead === true;
    const time = toTime(event);
    grab.current = { x: event.clientX, time, isScrubbing };
    if (isScrubbing && !isOnHead) transport.seek(time);
  }

  function onPointerMove(event: PointerEvent) {
    const start = grab.current;
    if (!start) return;
    const time = toTime(event);
    if (start.isScrubbing) transport.seek(time);
    else if (dragged || Math.abs(event.clientX - start.x) >= MIN_DRAG) {
      setDragged({ from: start.time, to: time });
    }
  }

  function onPointerUp(event: PointerEvent) {
    const start = grab.current;
    grab.current = null;
    setDragged(null);
    if (!start || start.isScrubbing) return;
    if (!dragged) {
      transport.seek(toTime(event));
      return;
    }
    const span = toSpan(start.time, toTime(event));
    transport.seek(span.start);
    onSpan?.(span);
  }

  const selection = dragged ? toSpan(dragged.from, dragged.to) : null;
  const visible = marks.filter(
    ({ span }) => (span.end ?? span.start) >= shown.start && span.start <= shown.end,
  );
  const place = ({ start, end }: Pick<Span, "start" | "end">) => {
    const left = Math.max(toPercent(start), 0);
    return { left: `${left}%`, width: `${Math.min(toPercent(end ?? start), 100) - left}%` };
  };

  return (
    <section
      aria-label="Timeline"
      className={`flex flex-col gap-2 px-4 py-2 ${isTall ? "min-h-0 flex-1 bg-panel py-4" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-1">
        {props.lead}
        {hasTrack && (
          <>
            <IconButton label="Back one frame (,)" onClick={() => transport.step(-1)}>
              <SkipBack size={15} />
            </IconButton>
            <IconButton label={clock.isPlaying ? "Pause (Space)" : "Play (Space)"} onClick={transport.toggle}>
              {clock.isPlaying ? <Pause size={17} /> : <Play size={17} />}
            </IconButton>
            <IconButton label="Forward one frame (.)" onClick={() => transport.step(1)}>
              <SkipForward size={15} />
            </IconButton>
            <span ref={readout} className="min-w-0 truncate px-1 font-mono text-[13px] text-muted" />
            <span className="ml-auto flex shrink-0 items-center gap-1">
              {onSpan && (
                <IconButton label="Comment on this moment (M)" onClick={markMoment}>
                  <MessageSquarePlus size={16} />
                </IconButton>
              )}
              {sound && (
                <IconButton
                  label={sound.isHeard ? "Mute" : "Listen to this one"}
                  aria-pressed={sound.isHeard}
                  onClick={sound.onToggle}
                >
                  {sound.isHeard ? <Volume2 size={16} /> : <VolumeX size={16} />}
                </IconButton>
              )}
              {isLeader && (
                <>
                  <IconButton
                    label="Loop"
                    aria-pressed={playback.loops}
                    className={playback.loops ? "bg-accent-soft text-accent!" : ""}
                    onClick={() => {
                      const time = transport.now();
                      onPlayback((latest) => ({ ...latest, loops: !latest.loops }));
                      transport.follow(time);
                    }}
                  >
                    <Repeat size={15} />
                  </IconButton>
                  <select
                    aria-label="Speed"
                    value={clock.speed}
                    onChange={(event) => transport.setSpeed(Number(event.target.value))}
                    className="control"
                  >
                    {SPEEDS.map((speed) => (
                      <option key={speed} value={speed}>
                        {speed}x
                      </option>
                    ))}
                  </select>
                </>
              )}
            </span>
          </>
        )}
      </div>
      {hasTrack && (
        <div
          ref={track}
          data-testid={onSpan ? "track" : "track-read-only"}
          title={onSpan ? "Drag to comment on a range. Scroll to zoom." : undefined}
          className={`relative touch-none overflow-hidden rounded-2xl bg-raised select-none ${onSpan ? "cursor-text" : "cursor-pointer"} ${isTall ? "min-h-24 flex-1" : "h-12"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            grab.current = null;
            setDragged(null);
          }}
        >
          {waveform && <canvas ref={canvas} className="absolute inset-0 size-full" />}
          {selection && (
            <div className="absolute inset-y-0 bg-mark/35" style={place(selection)}>
              <span className="absolute top-1 left-1 text-xs whitespace-nowrap">
                {formatClock(selection.start)} to {formatClock(selection.end ?? selection.start)}
              </span>
            </div>
          )}
          {visible.map(({ key, label, span }) => (
            <div
              key={key}
              className={`pointer-events-none absolute inset-y-0 border-l-2 border-mark ${span.end === null ? "" : key === activeKey ? "bg-mark/30" : "bg-mark/15"}`}
              style={place(span)}
            >
              <button
                type="button"
                aria-label={`Comment ${label} on the timeline`}
                className={`pointer-events-auto absolute bottom-0 left-0 rounded-tr-lg bg-mark px-1 text-xs font-semibold text-black ${key === activeKey ? "z-10 ring-2 ring-text" : ""}`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => {
                  props.onSelect(key);
                  transport.seek(span.start);
                }}
              >
                {shortLabel(label)}
              </button>
            </div>
          ))}
          <div ref={playhead} className="pointer-events-none absolute inset-y-0 w-0.5 bg-accent">
            <span className="absolute top-0 -left-[5px] size-3 rounded-full bg-accent" />
          </div>
        </div>
      )}
    </section>
  );
}
