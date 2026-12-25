import { type ButtonHTMLAttributes, type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { buttonWidth } from "../clay/button.ts";
import { clayFrame, FRAME } from "../clay/frame.ts";
import { CLAY, SHADOW } from "../clay/palette.ts";
import { ClayCover, coverWithLogo, disposeMesh, studio } from "./studio.ts";
import { type Theme, useTheme } from "./theme.ts";

// clay that has not been chosen is plain, with coloured letters. choosing it swaps them round
const plain: Record<Theme, { color: string; approve: string; deny: string }> = {
  light: { color: CLAY.white, approve: CLAY.green, deny: CLAY.red },
  dark: { color: "#5b6070", approve: "#35d07a", deny: "#ff6a62" },
};
const TONES = {
  submit: () => ({ color: CLAY.violet, ink: CLAY.yellow }),
  approve: (theme: Theme) => ({ color: plain[theme].color, ink: plain[theme].approve }),
  approved: () => ({ color: CLAY.green, ink: CLAY.white }),
  deny: (theme: Theme) => ({ color: plain[theme].color, ink: plain[theme].deny }),
  denied: () => ({ color: CLAY.red, ink: CLAY.white }),
  pin: () => ({ color: CLAY.yellow, ink: CLAY.ink }),
};
export type ClayTone = keyof typeof TONES;
const shadowFor = (theme: Theme) => (theme === "dark" ? "#000000" : SHADOW);

type ClayProps = {
  // what the clay says. only has the letters in clay/letters.ts
  label: string;
  // what else it may say later, so that it is wide enough and never changes size
  others?: string[];
  tone: ClayTone;
  // how many pixels tall it is
  unit: number;
  isPressable?: boolean;
  // shown until the clay is ready, and what screen readers read
  children: ReactNode;
};

export function Clay({ label, others = [], tone, unit, isPressable = false, children }: ClayProps) {
  const theme = useTheme();
  const element = useRef<HTMLSpanElement>(null);
  const cover = useRef<ClayCover>(null);
  const { color, ink } = TONES[tone](theme);
  const minWidth = Math.max(...[label, ...others].map((text) => buttonWidth(text, {})));

  useEffect(() => {
    if (!element.current) return;
    const created = new ClayCover(element.current, isPressable ? element.current.closest("button") : null);
    cover.current = created;
    return () => created.remove();
  }, [isPressable]);
  useEffect(() => {
    cover.current?.show({ label, color, ink, minWidth, shadow: shadowFor(theme) });
  }, [label, color, ink, minWidth, theme]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the clay reads its size from the style
  useEffect(() => cover.current?.resize(), [unit]);

  // the clay sets the rest of its own style, so nothing else here may change between renders
  const style = { "--unit": `${unit}px`, "--clay": color, "--ink": ink, width: minWidth * unit };
  return (
    <span ref={element} className="clay" style={style as CSSProperties}>
      <span className="clay-plain">{children}</span>
    </span>
  );
}

type ClayButtonProps = Omit<ClayProps, "isPressable"> & ButtonHTMLAttributes<HTMLButtonElement>;

export function ClayButton({
  label,
  others,
  tone,
  unit,
  children,
  className = "",
  ...props
}: ClayButtonProps) {
  return (
    <button type="button" className={`clay-button shrink-0 rounded-full ${className}`} {...props}>
      <Clay isPressable {...{ label, others, tone, unit }}>
        {children}
      </Clay>
    </button>
  );
}

export function Logo() {
  const theme = useTheme();
  const element = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (element.current) return coverWithLogo(element.current, shadowFor(theme));
  }, [theme]);
  return (
    <span ref={element} className="clay clay-logo" style={{ "--unit": "34px" } as CSSProperties}>
      <span className="clay-plain">float</span>
    </span>
  );
}

const ROLL = 0.2;
const FRAME_UNIT = 34;
// room for the shadow
const FRAME_MARGIN = 1.4;

// the colourful rolls of clay round the work
export function ClayFrame({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const wrapper = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    const owner = {};
    const draw = () =>
      studio.enqueue(owner, (stage) => {
        const target = canvas.current;
        const [width, height] = [element.clientWidth / FRAME_UNIT, element.clientHeight / FRAME_UNIT];
        if (!target || width < 2 || height < 2) return;
        const scale = Math.min(Math.max(devicePixelRatio * 1.5, 2), 3) * FRAME_UNIT;
        const view = { width: width + FRAME_MARGIN, height: height + FRAME_MARGIN, tilt: 0 };
        target.width = Math.round(view.width * scale);
        target.height = Math.round(view.height * scale);
        const rolls = clayFrame(width - ROLL * 2, height - ROLL * 2, ROLL, FRAME);
        stage.draw(rolls, { ...view, shadow: shadowFor(theme) }, target);
        disposeMesh(rolls);
      });
    let timer: ReturnType<typeof setTimeout>;
    // stretches the old one while the window is being resized
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(draw, 120);
    });
    observer.observe(element);
    draw();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      studio.cancel(owner);
    };
  }, [theme]);

  const outset = (-FRAME_MARGIN / 2) * FRAME_UNIT;
  const size = `calc(100% + ${FRAME_MARGIN * FRAME_UNIT}px)`;
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div ref={wrapper} className="relative m-3 min-h-0 min-w-0 flex-1 p-2.5">
        <div className="relative flex size-full min-h-0 flex-col overflow-hidden rounded-xl bg-stage">
          {children}
        </div>
        <canvas
          ref={canvas}
          className="pointer-events-none absolute max-w-none"
          style={{ left: outset, top: outset, width: size, height: size }}
        />
      </div>
    </div>
  );
}
