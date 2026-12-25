import { type ReactNode, useRef, useState } from "react";
import type { Item, Span, Timing } from "../core/schema.ts";
import { frameAt, frameStart } from "../core/timing.ts";
import { ClayFrame } from "./clay.tsx";
import type { Playback } from "./clock.ts";
import { GifCanvas } from "./gif-canvas.tsx";
import { type ImageMark, ImageStage, type ImageStageProps, type Picture } from "./image-stage.tsx";
import { drawFrame, drawMarkedView } from "./marked-view.ts";
import { type TimedMark, Timeline } from "./timeline.tsx";
import {
  type OnPlayback,
  readDuration,
  type Transport,
  useFrames,
  useMediaSync,
  useTransport,
} from "./transport.ts";
import { useWaveform } from "./waveform.ts";

// what the user is pointing at, before they have written about it
export type Pointing<Anchor> = {
  anchor: Anchor | null;
  span: Span | null;
  capture: Promise<Blob> | null;
};

export type TimedProps = {
  item: Item;
  playback: Playback;
  onPlayback: OnPlayback;
  // the item under review, rather than a previous version beside it
  isLeader: boolean;
  isHeard: boolean;
  onHear: () => void;
  moments: TimedMark[];
  activeKey: string | null;
  onSelect: (key: string) => void;
};

const MOMENT = 0.05;

export function isDuring({ start, end }: Span, time: number, timing: Timing | null): boolean {
  const frame = frameAt(timing, time);
  if (frame === null) return time >= start - MOMENT && time <= (end ?? start) + MOMENT;
  return frame >= (frameAt(timing, start) ?? 0) && frame <= (frameAt(timing, end ?? start) ?? 0);
}

// marks belong to certain frames, and would point at the wrong thing on the others
function useMarksNow(marks: (ImageMark & { span: Span | null })[], transport: Transport): ImageMark[] {
  const keysAt = (time: number) =>
    marks
      .filter(({ span }) => !span || isDuring(span, time, transport.timing))
      .map(({ key }) => key)
      .join(" ");
  const [keys, setKeys] = useState("");
  useFrames(() => {
    const next = keysAt(transport.now());
    if (next !== keys) setKeys(next);
  }, transport.playback.clock.isPlaying);
  const shown = new Set(keys.split(" "));
  return marks.filter(({ key }) => shown.has(key));
}

type FrameStageProps = TimedProps &
  Pick<ImageStageProps, "title" | "view" | "onView" | "caption" | "actions"> & {
    src: string;
    marks: (ImageMark & { span: Span | null })[];
    pending: Pointing<ImageMark["anchor"]> | null;
    onPoint?: (pointing: Pointing<ImageMark["anchor"]>) => void;
  };

// videos and gifs: a picture to draw on, with a timeline under it
export function FrameStage(props: FrameStageProps) {
  const { item, src, playback, onPlayback, isLeader, onPoint, pending } = props;
  const isVideo = item.kind === "video";
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const transport = useTransport({
    ...{ playback, onPlayback, duration, isLeader },
    timing: item.timing,
    range: pending?.span ?? null,
    media: video,
  });
  useMediaSync(video, transport);
  const marks = useMarksNow(props.marks, transport);

  // seeking takes a moment, and until then the frame before is still on screen
  async function capture(draw: (source: CanvasImageSource, width: number, height: number) => Promise<Blob>) {
    const element = video.current;
    if (element) {
      if (element.seeking) {
        await new Promise((resolve) => element.addEventListener("seeked", resolve, { once: true }));
      }
      return draw(element, element.videoWidth, element.videoHeight);
    }
    if (!canvas.current) throw new Error("There is no picture to draw on");
    return draw(canvas.current, canvas.current.width, canvas.current.height);
  }

  function momentAt(time: number): Span {
    const frame = frameAt(item.timing, time);
    const start = frame === null ? null : frameStart(item.timing, frame);
    return { start: start ?? time, end: null, clip: null };
  }
  function onMark(anchor: ImageMark["anchor"]) {
    const time = transport.now();
    const range = pending?.span?.end && isDuring(pending.span, time, item.timing) ? pending.span : null;
    onPoint?.({
      anchor,
      span: range ?? momentAt(time),
      capture: capture((source) => drawMarkedView(source, anchor)),
    });
  }

  const renderPicture = ({ title, className, style, onSize, onFail }: Picture) =>
    isVideo ? (
      <video
        ref={video}
        src={src}
        aria-label={title}
        muted={!props.isHeard}
        playsInline
        preload="auto"
        onLoadedMetadata={({ currentTarget }) => {
          onSize({ width: currentTarget.videoWidth, height: currentTarget.videoHeight });
        }}
        onDurationChange={({ currentTarget }) => setDuration(readDuration(currentTarget))}
        onError={onFail}
        className={className}
        style={style}
      />
    ) : (
      <GifCanvas
        ref={canvas}
        {...{ src, title, transport, className, style }}
        onLoad={(gif) => {
          setDuration(gif.duration);
          onSize(gif);
        }}
        onError={onFail}
      />
    );

  const timeline = {
    transport,
    marks: props.moments,
    activeKey: props.activeKey,
    onSelect: props.onSelect,
    pending: pending?.span ?? null,
    onSpan: onPoint
      ? (span: Pick<Span, "start" | "end">) =>
          onPoint({
            anchor: pending?.anchor ?? null,
            span: { ...span, clip: null },
            capture: pending?.anchor ? pending.capture : span.end === null ? capture(drawFrame) : null,
          })
      : undefined,
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ImageStage
        title={props.title}
        view={props.view}
        onView={props.onView}
        caption={props.caption}
        actions={props.actions}
        marks={marks}
        activeKey={props.activeKey}
        onSelect={props.onSelect}
        failure={`This ${isVideo ? "video" : "GIF"} could not be displayed.`}
        onMark={onPoint && onMark}
        onMarkStart={() => playback.clock.isPlaying && transport.pause()}
      >
        {renderPicture}
      </ImageStage>
      {isVideo ? (
        <VideoTimeline {...timeline} src={src} isHeard={props.isHeard} onHear={props.onHear} />
      ) : (
        <Timeline {...timeline} />
      )}
    </div>
  );
}

type SoundProps = { src: string; isHeard: boolean; onHear: () => void };

function VideoTimeline({ src, isHeard, onHear, ...props }: Parameters<typeof Timeline>[0] & SoundProps) {
  const waveform = useWaveform(src);
  return (
    <Timeline {...props} waveform={waveform} sound={waveform ? { isHeard, onToggle: onHear } : undefined} />
  );
}

type AudioStageProps = TimedProps & {
  src: string;
  title: string;
  caption?: string;
  actions?: ReactNode;
  pending: Pointing<never> | null;
  onPoint?: (pointing: Pointing<never>) => void;
};

export function AudioStage(props: AudioStageProps) {
  const { item, src, playback, onPlayback, isLeader, isHeard, onPoint, pending } = props;
  const audio = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const waveform = useWaveform(src);
  const transport = useTransport({
    ...{ playback, onPlayback, duration, isLeader },
    timing: item.timing,
    range: pending?.span ?? null,
    media: audio,
  });
  useMediaSync(audio, transport);
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-testid={onPoint ? "stage" : "stage-read-only"}
      data-status={failed ? "failed" : duration === null ? "loading" : "ready"}
    >
      {(props.caption || props.actions) && (
        <div className="flex min-h-10 items-center px-4 py-1">
          <span className="px-2 font-medium">{props.caption}</span>
          <span className="ml-auto">{props.actions}</span>
        </div>
      )}
      {failed && <p className="p-6 text-deny">This audio could not be played.</p>}
      <audio
        ref={audio}
        src={src}
        aria-label={props.title}
        muted={!isHeard}
        preload="auto"
        onDurationChange={({ currentTarget }) => setDuration(readDuration(currentTarget))}
        onError={() => setFailed(true)}
      />
      <ClayFrame>
        <Timeline
          isTall
          transport={transport}
          marks={props.moments}
          activeKey={props.activeKey}
          onSelect={props.onSelect}
          pending={pending?.span ?? null}
          waveform={waveform}
          sound={{ isHeard, onToggle: props.onHear }}
          onSpan={
            onPoint && ((span) => onPoint({ anchor: null, span: { ...span, clip: null }, capture: null }))
          }
        />
      </ClayFrame>
      {onPoint && (
        <p className="px-4 pb-3 text-muted">
          Drag across the sound to comment on a range, or press M for a moment.
        </p>
      )}
    </div>
  );
}
