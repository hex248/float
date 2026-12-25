import { useEffect, useRef } from "react";
import { CHEER, createCheer } from "../clay/cheer.ts";
import { SHADOW } from "../clay/palette.ts";
import { POSES } from "../clay/piece.ts";
import { disposeMesh, studio } from "./studio.ts";
import { useTheme } from "./theme.ts";

const SCALE = 140;

// plays once over the page when a review has been sent
export function Celebration({ onDone }: { onDone: () => void }) {
  const theme = useTheme();
  const canvas = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const shadow = theme === "dark" ? "#000000" : SHADOW;

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      done.current();
      return;
    }
    const owner = {};
    let timer: ReturnType<typeof setTimeout>;
    let cheer: ReturnType<typeof createCheer> | null = null;
    let frame = 0;
    const next = () =>
      studio.enqueue(owner, (stage) => {
        if (!canvas.current) return;
        cheer ??= createCheer();
        cheer.pose(frame);
        stage.draw(cheer.group, { ...CHEER.view, tilt: -0.3, shadow }, canvas.current);
        frame += 1;
        if (frame < CHEER.frames) timer = setTimeout(next, 1000 / POSES);
      });
    next();
    // also ends when there is no webgl to draw it with
    const end = setTimeout(() => done.current(), (CHEER.frames / POSES) * 1000 + 300);
    return () => {
      clearTimeout(timer);
      clearTimeout(end);
      studio.cancel(owner);
      for (const mesh of cheer?.meshes ?? []) disposeMesh(mesh);
    };
  }, [shadow]);

  return (
    <div
      aria-hidden="true"
      className="celebration pointer-events-none fixed inset-0 z-50 grid place-content-center overflow-hidden"
    >
      <canvas
        ref={canvas}
        width={CHEER.view.width * SCALE}
        height={CHEER.view.height * SCALE}
        className="w-[min(62rem,143vw)] max-w-none"
      />
    </div>
  );
}
