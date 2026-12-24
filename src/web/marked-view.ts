import { shapeBounds } from "../core/feedback.ts";
import type { ImageAnchor } from "../core/schema.ts";

const MIN_CROP = 480;
const MAX_OUTPUT = 1600;
const COLOR = "#ffd60a";
const OUTLINE = "#000000";

function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  return image.decode().then(
    () => image,
    () => Promise.reject(new Error("Could not load an image to draw its marks")),
  );
}

export async function renderMarkedView(url: string, anchor: ImageAnchor): Promise<Blob> {
  return drawMarkedView(await loadImage(url), anchor);
}

const toBlob = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not draw the marked image"))));
  });

// the whole picture as it is now
export function drawFrame(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(source, 0, 0);
  return toBlob(canvas);
}

// a crop around the mark with some context, scaled so that the agent can see it clearly
export function drawMarkedView(source: CanvasImageSource, { shape, image }: ImageAnchor): Promise<Blob> {
  const { width: naturalWidth, height: naturalHeight } = image;
  const bounds = shapeBounds(shape);

  const width = Math.min(naturalWidth, Math.ceil(Math.max(MIN_CROP, bounds.width * 1.5)));
  const height = Math.min(naturalHeight, Math.ceil(Math.max(MIN_CROP, bounds.height * 1.5)));
  const clamp = (value: number, max: number) => Math.round(Math.min(Math.max(value, 0), max));
  const left = clamp(bounds.x + bounds.width / 2 - width / 2, naturalWidth - width);
  const top = clamp(bounds.y + bounds.height / 2 - height / 2, naturalHeight - height);

  const longest = Math.max(width, height);
  const scale = longest > MAX_OUTPUT ? MAX_OUTPUT / longest : Math.max(1, Math.floor(960 / longest));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not draw the marked image");
  context.imageSmoothingEnabled = scale < 1;
  context.drawImage(source, left, top, width, height, 0, 0, canvas.width, canvas.height);

  const path = new Path2D();
  const toX = (x: number) => (x - left) * scale;
  const toY = (y: number) => (y - top) * scale;
  if (shape.type === "point") {
    // a ring with a gap in the middle, so the pixel itself stays visible
    const x = toX(shape.x + 0.5);
    const y = toY(shape.y + 0.5);
    path.arc(x, y, 14 + scale / 2, 0, Math.PI * 2);
  } else if (shape.type === "rect") {
    path.rect(toX(shape.x), toY(shape.y), shape.width * scale, shape.height * scale);
  } else {
    for (const [x, y] of shape.points) path.lineTo(toX(x), toY(y));
    path.closePath();
  }
  context.lineJoin = "round";
  for (const [color, lineWidth] of [
    [OUTLINE, 6],
    [COLOR, 3],
  ] as const) {
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.stroke(path);
  }

  return toBlob(canvas);
}
