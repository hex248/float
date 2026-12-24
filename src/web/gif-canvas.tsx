import { type CSSProperties, type Ref, useEffect, useRef, useState } from "react";
import { decodeFrame, type Gif, type GifFrame, parseGif } from "../core/gif.ts";
import { frameAt } from "../core/timing.ts";
import { type Transport, useFrames } from "./transport.ts";

// going backwards means drawing again from the start, so a copy is kept every so often to start from instead
const COPY_EVERY = 25;

// frames only hold what changed, so each is drawn over the ones before it
class GifPainter {
  private readonly picture: OffscreenCanvasRenderingContext2D;
  private readonly copies = new Map<number, ImageData>();
  private drawn = -1;
  private beforeFrame: ImageData | null = null;

  constructor(
    private readonly bytes: Uint8Array,
    readonly gif: Gif,
  ) {
    const context = new OffscreenCanvas(gif.width, gif.height).getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Could not draw the GIF");
    this.picture = context;
  }

  private clearUp({ disposal, x, y, width, height }: GifFrame): void {
    if (disposal === "clear") this.picture.clearRect(x, y, width, height);
    if (disposal === "restore" && this.beforeFrame) this.picture.putImageData(this.beforeFrame, 0, 0);
  }

  // expects the frame before it to have been cleared up
  private draw(index: number): void {
    this.drawn = index;
    const frame = this.gif.frames[index];
    if (!frame) return;
    const { width, height } = this.gif;
    if (index % COPY_EVERY === 0 && !this.copies.has(index)) {
      this.copies.set(index, this.picture.getImageData(0, 0, width, height));
    }
    if (frame.disposal === "restore") this.beforeFrame = this.picture.getImageData(0, 0, width, height);
    if (frame.width === 0 || frame.height === 0) return;
    const area = this.picture.getImageData(frame.x, frame.y, frame.width, frame.height);
    decodeFrame(this.bytes, frame).forEach((color, pixel) => {
      if (color === frame.transparent) return;
      area.data.set(frame.palette.subarray(color * 3, color * 3 + 3), pixel * 4);
      area.data[pixel * 4 + 3] = 255;
    });
    this.picture.putImageData(area, frame.x, frame.y);
  }

  paint(target: HTMLCanvasElement, frame: number): void {
    if (frame < this.drawn) {
      const start = Math.floor(frame / COPY_EVERY) * COPY_EVERY;
      const copy = this.copies.get(start);
      if (copy) this.picture.putImageData(copy, 0, 0);
      this.draw(start);
    }
    while (this.drawn < frame) {
      const previous = this.gif.frames[this.drawn];
      if (previous) this.clearUp(previous);
      this.draw(this.drawn + 1);
    }
    const context = target.getContext("2d");
    context?.clearRect(0, 0, target.width, target.height);
    context?.drawImage(this.picture.canvas, 0, 0);
  }
}

type GifCanvasProps = {
  src: string;
  title: string;
  transport: Transport;
  className: string;
  style: CSSProperties;
  onLoad: (gif: Gif) => void;
  onError: () => void;
  ref: Ref<HTMLCanvasElement>;
};

export function GifCanvas(props: GifCanvasProps) {
  const { src, transport } = props;
  const own = useRef<HTMLCanvasElement>(null);
  const [painter, setPainter] = useState<GifPainter | null>(null);
  const painted = useRef(-1);
  const events = useRef(props);
  events.current = props;

  useEffect(() => {
    let isCurrent = true;
    fetch(src)
      .then((response) => response.bytes())
      .then((bytes) => {
        if (!isCurrent) return;
        const loaded = new GifPainter(bytes, parseGif(bytes));
        setPainter(loaded);
        events.current.onLoad(loaded.gif);
      })
      .catch(() => isCurrent && events.current.onError());
    return () => {
      isCurrent = false;
    };
  }, [src]);

  useFrames(() => {
    const frame = frameAt(transport.timing, transport.now()) ?? 0;
    if (!painter || !own.current || painted.current === frame) return;
    painted.current = frame;
    painter.paint(own.current, frame);
  }, transport.playback.clock.isPlaying);

  return (
    <canvas
      ref={(element) => {
        own.current = element;
        if (typeof props.ref === "function") props.ref(element);
        else if (props.ref) props.ref.current = element;
      }}
      role="img"
      aria-label={props.title}
      width={painter?.gif.width}
      height={painter?.gif.height}
      className={props.className}
      style={props.style}
    />
  );
}
