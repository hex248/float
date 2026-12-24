import { Brush, Hand, MapPin, Pause, Play, Spline, Square } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Camera, Item, Lighting, ModelAnchor, Tuning } from "../core/schema.ts";
import { findCenter } from "../core/surface.ts";
import { type Clock, readClock, startClock, stopClock } from "./clock.ts";
import { LIGHTING_LABELS } from "./model/lighting.ts";
import type { FileUrl } from "./model/load.ts";
import { usesTime } from "./model/shaders.ts";
import { type ModelTool, ModelViewer, type Position } from "./model/viewer.ts";
import { Pin } from "./pin.tsx";
import { Toolbar, type ToolOption, useTool } from "./toolbar.tsx";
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

type ModelStageProps = {
  item: Item;
  fileUrl: FileUrl;
  marks: ModelMark[];
  activeKey: string | null;
  // null frames the whole model
  view: Camera | null;
  onView: (view: Camera | null) => void;
  lighting: Lighting;
  // left out when another stage beside this one controls it
  onLighting?: (lighting: Lighting) => void;
  clock: Clock;
  onClock: (clock: Clock) => void;
  tuning: Tuning[];
  onTune?: (key: Omit<Tuning, "value">, value: number | null) => void;
  // the values are hidden when this is only here for comparison
  showTuning: boolean;
  caption?: string;
  actions?: ReactNode;
  // the mark being commented on now, which the brush keeps adding to
  pending?: ModelAnchor | null;
  // without this, the stage can only be looked at
  onMark?: (anchor: ModelAnchor, capture: Promise<Blob>) => void;
  onSelect: (key: string) => void;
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
  const { item, fileUrl, marks, activeKey, view, onView, lighting, onLighting, pending, onMark } = props;
  const { clock, onClock, tuning } = props;
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<ModelViewer>(null);
  const pins = useRef(new Map<string, HTMLButtonElement>());
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [problem, setProblem] = useState("");
  const [chosenTool, setTool] = useTool(TOOLS, "point");
  const [brushSize, setBrushSize] = useState(28);
  const [trail, setTrail] = useState<Position[] | null>(null);
  const [pointer, setPointer] = useState<Position | null>(null);
  const tool = onMark ? chosenTool : "navigate";

  // the viewer outlives renders, so it reads the current props from here
  const latest = useRef({ marks, onView });
  latest.current = { marks, onView };
  const source = useRef({ item, fileUrl });

  function placePins() {
    for (const { key, anchor } of latest.current.marks) {
      const pin = pins.current.get(key);
      const center = findCenter(anchor.samples);
      const place = center && viewer.current?.locate(anchor, center);
      if (!pin || !place) continue;
      pin.style.transform = `translate(${place.x}px, ${place.y - 24}px)`;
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
      () => setStatus("ready"),
      (cause) => {
        console.warn(cause);
        setStatus("failed");
        setProblem(cause instanceof Error ? cause.message : "");
      },
    );
    return () => {
      created.dispose();
      viewer.current = null;
    };
  }, []);

  useEffect(() => viewer.current?.setLighting(lighting), [lighting]);
  useEffect(() => viewer.current?.setView(view), [view]);
  useEffect(() => viewer.current?.setClock(clock), [clock]);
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
    if (!trail || !start || !current || !onMark) return;
    const moved = Math.max(...trail.map(({ x, y }) => Math.hypot(x - start.x, y - start.y)));

    let anchor: ModelAnchor | null = null;
    if (tool === "point") {
      if (moved < CLICK_DISTANCE) anchor = current.markPoint(start);
    } else if (tool === "brush") {
      // a single dab needs a second point to have any length
      const stroke = [...trail, { x: start.x + 0.01, y: start.y }];
      const earlier = pending?.tool === "brush" ? pending : null;
      anchor = current.markArea("brush", drawnArea(tool, moved > 0 ? trail : stroke, brushSize), earlier);
    } else if (tool !== "navigate" && moved >= CLICK_DISTANCE) {
      anchor = current.markArea(tool, drawnArea(tool, trail, brushSize), null);
    }
    if (anchor) onMark(anchor, current.capture(anchor));
  }

  const cursor = { navigate: "cursor-grab active:cursor-grabbing", brush: "cursor-none" };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Toolbar
        caption={props.caption}
        tools={onMark && { options: TOOLS, current: tool, onChange: setTool }}
        onFit={() => onView(null)}
      >
        {usesTime(item) && (
          <IconButton
            label={clock.isPlaying ? "Pause" : "Play"}
            onClick={() => onClock(clock.isPlaying ? stopClock(readClock(clock)) : startClock(clock.at))}
          >
            {clock.isPlaying ? <Pause size={16} /> : <Play size={16} />}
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
            className="h-8 rounded border border-line bg-raised px-1.5"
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
        data-testid={onMark ? "stage" : "stage-read-only"}
        data-status={status}
        className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-stage select-none ${tool === "navigate" || tool === "brush" ? cursor[tool] : "cursor-crosshair"}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setPointer(null)}
        onPointerCancel={() => setTrail(null)}
        onDoubleClick={(event) => tool === "navigate" && viewer.current?.orbitAround(toStage(event))}
      >
        {status !== "ready" && (
          <p className={`absolute top-0 left-0 p-6 ${status === "failed" ? "text-deny" : "text-muted"}`}>
            {status === "failed" ? `This model could not be displayed. ${problem}` : "Loading..."}
          </p>
        )}
        {item.warnings.length > 0 && (
          <p className="pointer-events-none absolute inset-x-0 bottom-0 bg-panel/80 px-4 py-2 text-mark">
            {item.warnings.join(" ")}
          </p>
        )}
        <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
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
            <circle cx={pointer.x} cy={pointer.y} r={brushSize / 2} fill="none" className="stroke-mark" />
          )}
        </svg>
        {tool === "brush" && (
          <label
            className="absolute top-3 left-3 flex cursor-default items-center gap-2 rounded bg-panel/85 px-3 py-1.5"
            onPointerDown={(event) => event.stopPropagation()}
          >
            Brush size
            <input
              type="range"
              min={6}
              max={120}
              value={brushSize}
              onChange={(event) => setBrushSize(Number(event.target.value))}
              className="w-24 accent-mark"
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
    </div>
  );
}
