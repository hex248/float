import { Brush, Hand, MapPin, Pause, Play, Spline, Square } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Camera, Lighting, ModelAnchor, Span, Tuning } from "../core/schema.ts";
import { findCenter } from "../core/surface.ts";
import type { TuningKey } from "../core/tuning.ts";
import { ClayFrame } from "./clay.tsx";
import { REST_POSE } from "./clock.ts";
import { LoadingSign } from "./loading.tsx";
import type { ClipInfo } from "./model/animation.ts";
import { LIGHTING_LABELS } from "./model/lighting.ts";
import type { FileUrl } from "./model/load.ts";
import { ShaderError, usesTime } from "./model/shaders.ts";
import { type ModelTool, ModelViewer, type Position } from "./model/viewer.ts";
import { PIN_HEIGHT, Pin } from "./pin.tsx";
import { useTheme } from "./theme.ts";
import { isDuring, type Pointing, type TimedProps } from "./timed-stage.tsx";
import { Timeline } from "./timeline.tsx";
import { Toolbar, type ToolOption, useTool } from "./toolbar.tsx";
import { useTransport } from "./transport.ts";
import { TuningPanel } from "./tuning-panel.tsx";
import { IconButton } from "./ui.tsx";

const TOOLS: ToolOption<ModelTool>[] = [
  { tool: "navigate", label: "Move around, double-click to orbit a spot", shortcut: "v", icon: Hand },
  { tool: "point", label: "Comment on a point, drag to orbit", shortcut: "p", icon: MapPin },
  { tool: "rect", label: "Comment on a rectangle, right-drag to orbit", shortcut: "r", icon: Square },
  { tool: "lasso", label: "Comment on a freeform area, right-drag to orbit", shortcut: "l", icon: Spline },
  { tool: "brush", label: "Paint an area, right-drag to orbit", shortcut: "b", icon: Brush },
];

const CLICK_DISTANCE = 4;

export type ModelMark = { key: string; label: string; anchor: ModelAnchor };

type ModelStageProps = Omit<TimedProps, "isHeard" | "onHear"> & {
  fileUrl: FileUrl;
  marks: ModelMark[];
  // null frames the whole model
  view: Camera | null;
  onView: (view: Camera | null) => void;
  lighting: Lighting;
  // left out when another stage beside this one controls it
  onLighting?: (lighting: Lighting) => void;
  tuning: Tuning[];
  onTune?: (key: TuningKey, value: Tuning["value"] | null) => void;
  // the values are hidden when this is only here for comparison
  showTuning: boolean;
  onProblem?: (message: string) => void;
  isReported: boolean;
  caption?: string;
  actions?: ReactNode;
  // what is being commented on now, which the brush keeps adding to
  pending: Pointing<ModelAnchor> | null;
  // without this, the stage can only be looked at
  onPoint?: (pointing: Pointing<ModelAnchor>) => void;
};

function drawnPath(tool: ModelTool, trail: Position[]): string {
  const [start] = trail;
  const end = trail.at(-1);
  if (!start || !end) return "";
  if (tool === "rect") return `M${start.x} ${start.y}H${end.x}V${end.y}H${start.x}Z`;
  const line = `M${trail.map(({ x, y }) => `${x} ${y}`).join("L")}`;
  return tool === "lasso" ? `${line}Z` : line;
}

function drawnArea(tool: ModelTool, trail: Position[], brushSize: number) {
  const context = document.createElement("canvas").getContext("2d");
  const path = new Path2D(drawnPath(tool, trail));
  const margin = tool === "brush" ? brushSize / 2 : 0;
  const xs = trail.map(({ x }) => x);
  const ys = trail.map(({ y }) => y);
  if (context) {
    context.lineWidth = brushSize;
    context.lineCap = "round";
    context.lineJoin = "round";
  }
  return {
    from: { x: Math.min(...xs) - margin, y: Math.min(...ys) - margin },
    to: { x: Math.max(...xs) + margin, y: Math.max(...ys) + margin },
    contains: ({ x, y }: Position) =>
      (tool === "brush" ? context?.isPointInStroke(path, x, y) : context?.isPointInPath(path, x, y)) ?? false,
  };
}

export function ModelStage(props: ModelStageProps) {
  const { item, fileUrl, marks, activeKey, view, onView, lighting, onLighting, pending, onPoint } = props;
  const { playback, onPlayback, isLeader, tuning } = props;
  const { isPlaying } = playback.clock;
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<ModelViewer>(null);
  const pins = useRef(new Map<string, HTMLButtonElement>());
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [problem, setProblem] = useState("");
  const [chosenTool, setTool] = useTool(TOOLS, "point");
  const [brushSize, setBrushSize] = useState(28);
  const [trail, setTrail] = useState<Position[] | null>(null);
  const [pointer, setPointer] = useState<Position | null>(null);
  const tool = onPoint ? chosenTool : "navigate";
  const [clips, setClips] = useState<ClipInfo[]>([]);
  const clip = clips.find(({ name }) => name === (playback.clip ?? clips[0]?.name)) ?? null;
  const transport = useTransport({
    ...{ playback, onPlayback, isLeader },
    duration: clip?.duration ?? null,
    timing: null,
    range: pending?.span?.clip === clip?.name ? (pending?.span ?? null) : null,
  });

  // the viewer outlives renders, so it reads the current props from here
  const latest = useRef({ marks, onView, onProblem: props.onProblem });
  latest.current = { marks, onView, onProblem: props.onProblem };
  const source = useRef({ item, fileUrl });

  function placePins() {
    for (const { key, anchor } of latest.current.marks) {
      const pin = pins.current.get(key);
      const center = findCenter(anchor.samples);
      const place = center && viewer.current?.locate(anchor, center);
      if (!pin || !place) continue;
      pin.style.transform = `translate(${place.x}px, ${place.y - PIN_HEIGHT}px)`;
      if (place.isHidden !== null) pin.style.opacity = place.isHidden ? "0.35" : "1";
    }
  }
  const placeLatestPins = useRef(placePins);
  placeLatestPins.current = placePins;

  // the stage is remounted for every item, so the source never changes while it exists
  useEffect(() => {
    if (!container.current) return;
    let created: ModelViewer;
    try {
      created = new ModelViewer(
        container.current,
        (next) => latest.current.onView(next),
        () => placeLatestPins.current(),
      );
    } catch {
      setStatus("failed");
      setProblem("This browser cannot show 3D graphics.");
      return;
    }
    viewer.current = created;
    created.load(source.current.item, source.current.fileUrl).then(
      (found) => {
        setClips(found);
        setStatus("ready");
      },
      (cause) => {
        console.warn(cause);
        setStatus("failed");
        setProblem(cause instanceof Error ? cause.message : "");
        if (cause instanceof ShaderError) latest.current.onProblem?.(cause.message);
      },
    );
    return () => {
      created.dispose();
      viewer.current = null;
    };
  }, []);

  const theme = useTheme();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme decides the colour of the stage
  useEffect(() => {
    if (container.current) viewer.current?.setBackdrop(getComputedStyle(container.current).backgroundColor);
  }, [theme]);
  useEffect(() => viewer.current?.setLighting(lighting), [lighting]);
  useEffect(() => viewer.current?.setView(view), [view]);
  // always the latest, as what is playing depends on more than the clock
  useEffect(() =>
    viewer.current?.setMoment({ read: transport.scheduled, isPlaying, clip: clip?.name ?? null }),
  );
  useEffect(() => viewer.current?.setTuning(tuning), [tuning]);
  useEffect(() => viewer.current?.setTool(tool), [tool]);
  // before the browser paints, or a new pin would flash in the corner
  useLayoutEffect(() => {
    viewer.current?.setMarks(marks, activeKey);
    placeLatestPins.current();
  }, [marks, activeKey]);

  function toStage(event: PointerEvent | React.MouseEvent): Position {
    const box = container.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || tool === "navigate" || status !== "ready") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    // a click can still turn out to be a drag that turns the model, which should not stop it
    if (isPlaying && tool !== "point") transport.pause();
    setTrail([toStage(event)]);
  }

  function onPointerMove(event: PointerEvent) {
    const position = toStage(event);
    if (tool === "brush") setPointer(position);
    if (trail && event.isPrimary) setTrail([...trail, position]);
  }

  function onPointerUp() {
    const current = viewer.current;
    const [start] = trail ?? [];
    setTrail(null);
    if (!trail || !start || !current || !onPoint) return;
    const moved = Math.max(...trail.map(({ x, y }) => Math.hypot(x - start.x, y - start.y)));

    let anchor: ModelAnchor | null = null;
    if (tool === "point") {
      if (moved < CLICK_DISTANCE) anchor = current.markPoint(start);
    } else if (tool === "brush") {
      // a single dab needs a second point to have any length
      const stroke = [...trail, { x: start.x + 0.01, y: start.y }];
      const earlier = pending?.anchor?.tool === "brush" ? pending.anchor : null;
      anchor = current.markArea("brush", drawnArea(tool, moved > 0 ? trail : stroke, brushSize), earlier);
    } else if (tool !== "navigate" && moved >= CLICK_DISTANCE) {
      anchor = current.markArea(tool, drawnArea(tool, trail, brushSize), null);
    }
    if (!anchor) return;
    const { time } = current;
    // stays on the moment that was marked while the comment is written
    transport.seekPaused(time);
    const range = pending?.span?.end && isDuring(pending.span, time, null) ? pending.span : null;
    const span = clip && (range?.clip === clip.name ? range : { start: time, end: null, clip: clip.name });
    onPoint({ anchor, span, capture: current.capture(anchor) });
  }

  function onSpan(chosen: Pick<Span, "start" | "end">) {
    if (!clip) return;
    const span = { ...chosen, clip: clip.name };
    if (pending?.anchor) onPoint?.({ ...pending, span });
    else
      onPoint?.({ anchor: null, span, capture: span.end ? null : (viewer.current?.capture(null) ?? null) });
  }

  const cursor = { navigate: "cursor-grab active:cursor-grabbing", brush: "cursor-none" };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ClayFrame>
        <Toolbar
          caption={props.caption}
          tools={onPoint && { options: TOOLS, current: tool, onChange: setTool }}
          onFit={() => onView(null)}
        >
          {usesTime(item) && !clip && isLeader && (
            <IconButton label={isPlaying ? "Pause" : "Play"} onClick={transport.toggle}>
              {isPlaying ? <Pause size={16} /> : <Play size={16} />}
            </IconButton>
          )}
          {onLighting && (
            <select
              aria-label="Lighting"
              value={lighting}
              onChange={(event) => {
                const chosen = item.lighting.find((option) => option === event.target.value);
                if (chosen) onLighting(chosen);
              }}
              className="control"
            >
              {item.lighting.map((option) => (
                <option key={option} value={option}>
                  {LIGHTING_LABELS[option]}
                </option>
              ))}
            </select>
          )}
          {props.actions}
        </Toolbar>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a drawing surface, like a canvas */}
        <div
          ref={container}
          data-testid={onPoint ? "stage" : "stage-read-only"}
          data-status={status}
          className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-stage select-none ${tool === "navigate" || tool === "brush" ? cursor[tool] : "cursor-crosshair"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => setPointer(null)}
          onPointerCancel={() => setTrail(null)}
          onDoubleClick={(event) => tool === "navigate" && viewer.current?.orbitAround(toStage(event))}
        >
          {status === "loading" && <LoadingSign className="absolute inset-0" />}
          {status === "failed" && (
            <p className="absolute inset-x-0 top-0 bg-stage p-6 pt-20 text-deny">
              This model could not be displayed. {problem}
              {props.isReported && (
                <span className="mt-2 block text-text">
                  Your agent has been told. The fixed version will appear here.
                </span>
              )}
            </p>
          )}
          {item.warnings.length > 0 && (
            <p className="pointer-events-none absolute inset-x-0 bottom-0 bg-panel/90 px-4 py-2 text-accent">
              {item.warnings.join(" ")}
            </p>
          )}
          <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
            {trail && tool !== "point" && tool !== "brush" && (
              <path
                d={drawnPath(tool, trail)}
                stroke="black"
                strokeOpacity={0.7}
                fill="none"
                strokeLinejoin="round"
                strokeWidth={4}
              />
            )}
            {trail && tool !== "point" && (
              <path
                d={drawnPath(tool, trail)}
                className="stroke-mark"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={tool === "brush" ? brushSize : 2}
                strokeOpacity={tool === "brush" ? 0.5 : 1}
              />
            )}
            {tool === "brush" && pointer && (
              <g fill="none">
                <circle cx={pointer.x} cy={pointer.y} r={brushSize / 2} stroke="black" strokeWidth={3} />
                <circle cx={pointer.x} cy={pointer.y} r={brushSize / 2} className="stroke-mark" />
              </g>
            )}
          </svg>
          {tool === "brush" && (
            <label
              className="card absolute top-16 left-3 flex cursor-default items-center gap-2 px-3 py-1.5"
              onPointerDown={(event) => event.stopPropagation()}
            >
              Brush size
              <input
                type="range"
                min={6}
                max={120}
                value={brushSize}
                onChange={(event) => setBrushSize(Number(event.target.value))}
                className="w-24 accent-accent"
              />
            </label>
          )}
          {props.showTuning && status === "ready" && (
            <TuningPanel item={item} tuning={tuning} onTune={props.onTune} />
          )}
          {marks.map((mark) => (
            <Pin
              key={mark.key}
              label={mark.label}
              isActive={mark.key === activeKey}
              onSelect={() => props.onSelect(mark.key)}
              ref={(element) => {
                if (element) pins.current.set(mark.key, element);
                else pins.current.delete(mark.key);
              }}
            />
          ))}
        </div>
      </ClayFrame>
      {clips.length > 0 && (
        <Timeline
          transport={transport}
          marks={props.moments.filter(({ span }) => span.clip === clip?.name)}
          activeKey={activeKey}
          onSelect={props.onSelect}
          pending={pending?.span ?? null}
          onSpan={onPoint && onSpan}
          lead={
            isLeader && (
              <select
                aria-label="Animation"
                value={clip?.name ?? REST_POSE}
                onChange={(event) => {
                  const { value } = event.target;
                  onPlayback((latest) => ({
                    ...latest,
                    clip: value,
                    clock: { ...latest.clock, at: 0, since: performance.now() },
                  }));
                }}
                className="control max-w-48 min-w-16"
              >
                {clips.map(({ name }) => (
                  <option key={name}>{name}</option>
                ))}
                <option value={REST_POSE}>Rest pose</option>
              </select>
            )
          }
        />
      )}
    </div>
  );
}
