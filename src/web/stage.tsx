import { Hand, type LucideIcon, MapPin, Maximize, Spline, Square } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Anchor, Point, Shape } from "../core/schema.ts";
import { IconButton } from "./ui.tsx";

type Tool = "navigate" | "point" | "rect" | "lasso";
type Size = { width: number; height: number };
type Transform = { scale: number; x: number; y: number };
type Position = { x: number; y: number };
// relative to the fitted image, so two stages can share it even if their images differ in size
export type StageView = { zoom: number; centerX: number; centerY: number };
export type Mark = { key: string; label: string; anchor: Anchor };

const TOOLS: { tool: Tool; label: string; shortcut: string; icon: LucideIcon }[] = [
  { tool: "navigate", label: "Move around", shortcut: "v", icon: Hand },
  { tool: "point", label: "Comment on a point", shortcut: "p", icon: MapPin },
  { tool: "rect", label: "Comment on a rectangle", shortcut: "r", icon: Square },
  { tool: "lasso", label: "Comment on a freeform area", shortcut: "l", icon: Spline },
];

const MIN_SCALE = 0.02;
const MAX_SCALE = 64;
const MIN_DRAG = 4;
const MAX_LASSO_POINTS = 1000;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export function isTyping(event: KeyboardEvent): boolean {
  const { target } = event;
  return (
    target instanceof HTMLElement &&
    (target.matches("input, textarea, select") || target.closest("dialog") !== null)
  );
}

function fitTransform(stage: Size, image: Size): Transform {
  const margin = 32;
  const available = {
    width: Math.max(stage.width - margin, 1),
    height: Math.max(stage.height - margin, 1),
  };
  const ratio = Math.min(available.width / image.width, available.height / image.height);
  // small images such as pixel art grow by whole steps, so their pixels stay square
  const scale = clamp(ratio >= 2 ? Math.floor(ratio) : Math.min(ratio, 1), MIN_SCALE, MAX_SCALE);
  return {
    scale,
    x: (stage.width - image.width * scale) / 2,
    y: (stage.height - image.height * scale) / 2,
  };
}

function toView(transform: Transform, stage: Size, image: Size): StageView {
  return {
    zoom: transform.scale / fitTransform(stage, image).scale,
    centerX: (stage.width / 2 - transform.x) / (image.width * transform.scale),
    centerY: (stage.height / 2 - transform.y) / (image.height * transform.scale),
  };
}

function toTransform(view: StageView | null, stage: Size, image: Size): Transform {
  const fitted = fitTransform(stage, image);
  if (!view) return fitted;
  const scale = clamp(fitted.scale * view.zoom, MIN_SCALE, MAX_SCALE);
  return {
    scale,
    x: stage.width / 2 - view.centerX * image.width * scale,
    y: stage.height / 2 - view.centerY * image.height * scale,
  };
}

function rectBetween(from: Position, to: Position, image: Size): Shape {
  const left = Math.floor(clamp(Math.min(from.x, to.x), 0, image.width - 1));
  const top = Math.floor(clamp(Math.min(from.y, to.y), 0, image.height - 1));
  const right = Math.ceil(clamp(Math.max(from.x, to.x), left + 1, image.width));
  const bottom = Math.ceil(clamp(Math.max(from.y, to.y), top + 1, image.height));
  return { type: "rect", x: left, y: top, width: right - left, height: bottom - top };
}

function lassoThrough(positions: Position[], image: Size): Shape {
  const step = Math.ceil(positions.length / MAX_LASSO_POINTS);
  const points = positions
    .filter((_, index) => index % step === 0)
    .map(({ x, y }): Point => [Math.round(clamp(x, 0, image.width)), Math.round(clamp(y, 0, image.height))]);
  return { type: "lasso", points };
}

function shapePath(shape: Shape, { scale, x, y }: Transform): string {
  if (shape.type === "point") return "";
  const points: Point[] =
    shape.type === "lasso"
      ? shape.points
      : [
          [shape.x, shape.y],
          [shape.x + shape.width, shape.y],
          [shape.x + shape.width, shape.y + shape.height],
          [shape.x, shape.y + shape.height],
        ];
  return `M${points.map(([px, py]) => `${px * scale + x} ${py * scale + y}`).join("L")}Z`;
}

function pinPosition(shape: Shape, { scale, x, y }: Transform): Position {
  if (shape.type === "point") return { x: (shape.x + 0.5) * scale + x, y: (shape.y + 0.5) * scale + y };
  const corner: Point =
    shape.type === "rect"
      ? [shape.x + shape.width, shape.y]
      : shape.points.reduce((highest, point) => (point[1] < highest[1] ? point : highest));
  return { x: corner[0] * scale + x, y: corner[1] * scale + y };
}

type StageProps = {
  src: string;
  title: string;
  marks: Mark[];
  activeKey: string | null;
  // null fits the image to the stage
  view: StageView | null;
  onView: (view: StageView | null) => void;
  caption?: string;
  actions?: ReactNode;
  // without this, the stage can only be looked at
  onMark?: (anchor: Anchor) => void;
  onSelect: (key: string) => void;
};

export function Stage(props: StageProps) {
  const { src, title, marks, activeKey, view, onView, onMark, onSelect } = props;
  const stage = useRef<HTMLDivElement>(null);
  const [chosenTool, setTool] = useState<Tool>("point");
  const [stageSize, setStageSize] = useState<Size | null>(null);
  const [image, setImage] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [trail, setTrail] = useState<Position[] | null>(null);
  const panFrom = useRef<{ pointer: Position; transform: Transform } | null>(null);
  const tool = onMark ? chosenTool : "navigate";

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setStageSize({ width: element.clientWidth, height: element.clientHeight });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const transform = stageSize && image ? toTransform(view, stageSize, image) : null;

  function moveTo(next: Transform) {
    if (stageSize && image) onView(toView(next, stageSize, image));
  }

  function zoom(factor: number, center: Position) {
    if (!transform) return;
    const scale = clamp(transform.scale * factor, MIN_SCALE, MAX_SCALE);
    const ratio = scale / transform.scale;
    moveTo({
      scale,
      x: center.x - (center.x - transform.x) * ratio,
      y: center.y - (center.y - transform.y) * ratio,
    });
  }
  const latestZoom = useRef(zoom);
  latestZoom.current = zoom;

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    // react's wheel listener is passive, which would let the page scroll too
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      latestZoom.current(Math.exp(-pixels * 0.0015), {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") setTrail(null);
      const match = TOOLS.find(({ shortcut }) => shortcut === event.key.toLowerCase());
      if (match) setTool(match.tool);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  function toImage(event: PointerEvent): Position {
    const box = stage.current?.getBoundingClientRect();
    if (!box || !transform) return { x: 0, y: 0 };
    return {
      x: (event.clientX - box.left - transform.x) / transform.scale,
      y: (event.clientY - box.top - transform.y) / transform.scale,
    };
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!transform || !image || event.button > 1) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "navigate" || event.button === 1) {
      panFrom.current = { pointer: { x: event.clientX, y: event.clientY }, transform };
    } else {
      setTrail([toImage(event)]);
    }
  }

  function onPointerMove(event: PointerEvent) {
    const pan = panFrom.current;
    if (pan) {
      moveTo({
        scale: pan.transform.scale,
        x: pan.transform.x + event.clientX - pan.pointer.x,
        y: pan.transform.y + event.clientY - pan.pointer.y,
      });
    } else if (trail) {
      setTrail([...trail, toImage(event)]);
    }
  }

  function onPointerUp(event: PointerEvent) {
    panFrom.current = null;
    if (!trail || !image || !transform) return;
    setTrail(null);
    const end = toImage(event);
    const shape = shapeFrom([...trail, end], image, transform.scale);
    if (shape) onMark?.({ shape, image });
  }

  function shapeFrom(positions: Position[], size: Size, scale: number): Shape | null {
    const [start] = positions;
    const end = positions.at(-1);
    if (!start || !end) return null;
    if (tool === "point") {
      const x = Math.floor(end.x);
      const y = Math.floor(end.y);
      const inside = x >= 0 && y >= 0 && x < size.width && y < size.height;
      return inside ? { type: "point", x, y } : null;
    }
    const xs = positions.map(({ x }) => clamp(x, 0, size.width));
    const ys = positions.map(({ y }) => clamp(y, 0, size.height));
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    // ignores clicks, and drags that never touch the image
    if (width === 0 || height === 0 || Math.max(width, height) * scale < MIN_DRAG) return null;
    if (tool === "rect") return rectBetween(start, end, size);
    return positions.length >= 3 ? lassoThrough(positions, size) : null;
  }

  const preview = trail && image && transform && tool !== "point" && shapeFrom(trail, image, transform.scale);
  const shapes = [
    ...marks.map((mark) => ({ key: mark.key, shape: mark.anchor.shape })),
    ...(preview ? [{ key: "preview", shape: preview }] : []),
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        role="toolbar"
        aria-label="Tools"
        className="flex items-center gap-1 border-b border-line px-2 py-1"
      >
        {props.caption && <span className="shrink-0 px-2 font-medium">{props.caption}</span>}
        {onMark &&
          TOOLS.map(({ tool: name, label, shortcut, icon: Icon }) => (
            <IconButton
              key={name}
              label={`${label} (${shortcut.toUpperCase()})`}
              aria-pressed={tool === name}
              className={tool === name ? "bg-raised text-mark!" : ""}
              onClick={() => setTool(name)}
            >
              <Icon size={17} />
            </IconButton>
          ))}
        <span className="ml-auto min-w-0 truncate text-muted tabular-nums">
          {image && transform && `${image.width} x ${image.height}, ${Math.round(transform.scale * 100)}%`}
        </span>
        <IconButton label="Fit to view (0)" onClick={() => onView(null)}>
          <Maximize size={16} />
        </IconButton>
        {props.actions}
      </div>
      <div
        ref={stage}
        data-testid={onMark ? "stage" : "stage-read-only"}
        className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-stage select-none ${tool === "navigate" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          panFrom.current = null;
          setTrail(null);
        }}
      >
        {failed && <p className="p-6 text-deny">This image could not be displayed.</p>}
        <img
          src={src}
          alt={title}
          draggable={false}
          onError={() => setFailed(true)}
          onLoad={({ currentTarget }) =>
            setImage({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })
          }
          className="checkerboard absolute top-0 left-0 max-w-none origin-top-left"
          style={
            transform && image
              ? {
                  width: image.width * transform.scale,
                  height: image.height * transform.scale,
                  transform: `translate(${transform.x}px, ${transform.y}px)`,
                  imageRendering: transform.scale >= 2 ? "pixelated" : "auto",
                }
              : { visibility: "hidden" }
          }
        />
        {transform && (
          <>
            <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
              {shapes.map(({ key, shape }) => {
                const path = shapePath(shape, transform);
                return (
                  <g key={key} fill="none" strokeLinejoin="round">
                    <path
                      d={path}
                      stroke="black"
                      strokeOpacity={0.7}
                      strokeWidth={key === activeKey ? 6 : 4}
                    />
                    <path d={path} className="stroke-mark" strokeWidth={key === activeKey ? 3 : 2} />
                  </g>
                );
              })}
            </svg>
            {marks.map((mark) => {
              const position = pinPosition(mark.anchor.shape, transform);
              return (
                <button
                  key={mark.key}
                  type="button"
                  aria-label={`Comment ${mark.label}`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => onSelect(mark.key)}
                  className={`absolute top-0 left-0 flex h-6 min-w-6 items-center justify-center rounded-full rounded-bl-none border border-black bg-mark px-1.5 text-xs font-semibold text-black ${mark.key === activeKey ? "z-10 ring-2 ring-white" : ""}`}
                  style={{ transform: `translate(${position.x}px, ${position.y - 24}px)` }}
                >
                  {mark.label}
                </button>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
