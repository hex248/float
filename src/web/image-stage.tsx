import { Hand, MapPin, Spline, Square } from "lucide-react";
import { type CSSProperties, type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { ImageAnchor, Point, Shape } from "../core/schema.ts";
import { ClayFrame } from "./clay.tsx";
import { PIN_HEIGHT, Pin } from "./pin.tsx";
import { Toolbar, type ToolOption, useTool } from "./toolbar.tsx";

type Tool = "navigate" | "point" | "rect" | "lasso";
type Size = { width: number; height: number };
type Transform = { scale: number; x: number; y: number };
type Position = { x: number; y: number };
// relative to the fitted image, so two stages can share it even if their images differ in size
export type ImageView = { zoom: number; centerX: number; centerY: number };
export type ImageMark = { key: string; label: string; anchor: ImageAnchor };

const TOOLS: ToolOption<Tool>[] = [
  { tool: "navigate", label: "Move around", shortcut: "v", icon: Hand },
  { tool: "point", label: "Comment on a point", shortcut: "p", icon: MapPin },
  { tool: "rect", label: "Comment on a rectangle", shortcut: "r", icon: Square },
  { tool: "lasso", label: "Comment on a freeform area", shortcut: "l", icon: Spline },
];

// keeps a fitted image out from under the tools and its size
const MARGIN = 20;
const CLEAR_TOP = 64;
const CLEAR_BOTTOM = 36;
const MIN_SCALE = 0.02;
const MAX_SCALE = 64;
const MIN_DRAG = 4;
const MAX_LASSO_POINTS = 1000;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function fitTransform(stage: Size, image: Size): Transform {
  const available = {
    width: Math.max(stage.width - MARGIN * 2, 1),
    height: Math.max(stage.height - CLEAR_TOP - CLEAR_BOTTOM, 1),
  };
  const ratio = Math.min(available.width / image.width, available.height / image.height);
  // small images such as pixel art grow by whole steps, so their pixels stay square
  const scale = clamp(ratio >= 2 ? Math.floor(ratio) : Math.min(ratio, 1), MIN_SCALE, MAX_SCALE);
  return {
    scale,
    x: (stage.width - image.width * scale) / 2,
    y: CLEAR_TOP + (available.height - image.height * scale) / 2,
  };
}

function toView(transform: Transform, stage: Size, image: Size): ImageView {
  return {
    zoom: transform.scale / fitTransform(stage, image).scale,
    centerX: (stage.width / 2 - transform.x) / (image.width * transform.scale),
    centerY: (stage.height / 2 - transform.y) / (image.height * transform.scale),
  };
}

function toTransform(view: ImageView | null, stage: Size, image: Size): Transform {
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

// what is drawn on the stage: an image, or one frame of something that moves
export type Picture = {
  title: string;
  className: string;
  style: CSSProperties;
  onSize: (size: Size) => void;
  onFail: () => void;
};

export type ImageStageProps = {
  children: (picture: Picture) => ReactNode;
  failure?: string;
  title: string;
  marks: ImageMark[];
  activeKey: string | null;
  // null fits the image to the stage
  view: ImageView | null;
  onView: (view: ImageView | null) => void;
  caption?: string;
  actions?: ReactNode;
  // without this, the stage can only be looked at
  onMark?: (anchor: ImageAnchor) => void;
  // when the user starts to draw, so that what they are drawing on can hold still
  onMarkStart?: () => void;
  onSelect: (key: string) => void;
};

export function ImageStage(props: ImageStageProps) {
  const { title, marks, activeKey, view, onView, onMark, onSelect } = props;
  const stage = useRef<HTMLDivElement>(null);
  const [chosenTool, setTool] = useTool(TOOLS, "point");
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
      if (event.key === "Escape") setTrail(null);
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
      props.onMarkStart?.();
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
    if (shape) onMark?.({ kind: "image", shape, image });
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
    <ClayFrame>
      <Toolbar
        caption={props.caption}
        tools={onMark && { options: TOOLS, current: tool, onChange: setTool }}
        onFit={() => onView(null)}
      >
        {props.actions}
      </Toolbar>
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
        {failed && <p className="p-6 text-deny">{props.failure ?? "This image could not be displayed."}</p>}
        {props.children({
          title,
          onSize: setImage,
          onFail: () => setFailed(true),
          className: "checkerboard absolute top-0 left-0 max-w-none origin-top-left",
          style:
            transform && image
              ? {
                  width: image.width * transform.scale,
                  height: image.height * transform.scale,
                  transform: `translate(${transform.x}px, ${transform.y}px)`,
                  imageRendering: transform.scale >= 2 ? "pixelated" : "auto",
                }
              : { visibility: "hidden" },
        })}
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
                <Pin
                  key={mark.key}
                  label={mark.label}
                  isActive={mark.key === activeKey}
                  onSelect={() => onSelect(mark.key)}
                  style={{ transform: `translate(${position.x}px, ${position.y - PIN_HEIGHT}px)` }}
                />
              );
            })}
          </>
        )}
      </div>
      {image && transform && (
        <span className="pointer-events-none absolute bottom-3 left-3 z-20 rounded-full bg-panel/85 px-2.5 py-0.5 font-mono text-xs text-muted">
          {`${image.width} x ${image.height}, ${Math.round(transform.scale * 100)}%`}
        </span>
      )}
    </ClayFrame>
  );
}
