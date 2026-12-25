import type { Box3, Mesh } from "three";
import { type ButtonLook, buttonWidth, clayButton, clayWord } from "./clay/button.ts";
import { clayFrame } from "./clay/frame.ts";
import { type Hold, letGo } from "./clay/material.ts";
import { Piece, POSES } from "./clay/piece.ts";
import { Stage } from "./clay/stage.ts";
import { CLAY, FLOAT, SHADOW } from "./palette.ts";

const isStill = matchMedia("(prefers-reduced-motion: reduce)");
const find = <T extends Element>(selector: string) => document.querySelector<T>(selector) as T;

// plays by itself with no controls, so anyone who asked for less motion gets a still instead
const video = find<HTMLVideoElement>("video");
const playVideo = () => (isStill.matches ? video.pause() : void video.play().catch(() => {}));
isStill.addEventListener("change", playVideo);

// the film starts once it can be seen
const reveal = () => {
  find(".loading").classList.add("done");
  playVideo();
};

const labels = new Map<Element, (label: string) => void>();
const sound = find<HTMLButtonElement>('[data-clay="sound on"]');
let hasSound = false;
sound.addEventListener("click", () => {
  hasSound = !hasSound;
  video.muted = !hasSound;
  // asking for sound is asking for the video, even with less motion
  if (hasSound) video.play().catch(() => {});
  const label = hasSound ? "sound off" : "sound on";
  (sound.firstChild as Text).data = label;
  labels.get(sound)?.(label);
});

// quiet in a hidden tab, and back to what was chosen on return
document.addEventListener("visibilitychange", () => {
  video.muted = document.hidden || !hasSound;
});

const copied = new Map<Element, () => void>();
for (const button of document.querySelectorAll<HTMLElement>("[data-copies]")) {
  button.addEventListener("click", async () => {
    const text = find<HTMLElement>(`#${button.dataset.copies}`).textContent ?? "";
    const status = find("[role=status]");
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "Copied";
      copied.get(button)?.();
    } catch {
      // select it instead, so it can still be copied by hand
      getSelection()?.selectAllChildren(find("#setup"));
      status.textContent = "Selected, but not copied";
    }
  });
}

const BUTTONS = {
  github: { color: CLAY.violet, ink: CLAY.yellow, seed: 3 },
  "agent setup": { color: CLAY.orange, ink: CLAY.white, seed: 11 },
  "sound on": { color: CLAY.blue, ink: CLAY.white, seed: 31, minWidth: buttonWidth("sound off", {}) },
  // wide enough to say copied
  copy: { color: CLAY.green, ink: CLAY.white, seed: 23, minWidth: 3.1 },
} as const;
const NUMBERS: Record<string, string> = { "1": CLAY.blue, "2": CLAY.pink, "3": CLAY.yellow };

type Shaped = { mesh: Mesh; size: { width: number; height: number }; look?: ButtonLook; hold?: Hold };

function shape(name: string): Shaped {
  if (name === "word") {
    const mesh = clayWord("float", FLOAT, 5);
    mesh.scale.setScalar(0.62);
    return { mesh, size: { width: 3, height: 1.1 } };
  }
  const color = NUMBERS[name];
  if (color) {
    const mesh = clayWord(name, [color], 60 + Number(name));
    // letters sit on a line, but a number sits level with the middle of its text
    mesh.geometry.computeBoundingBox();
    const { min, max } = mesh.geometry.boundingBox as Box3;
    mesh.geometry.translate(0, -(min.y + max.y) / 2, 0);
    mesh.scale.setScalar(0.56);
    return { mesh, size: { width: 0.8, height: 1 } };
  }
  const look: ButtonLook = BUTTONS[name as keyof typeof BUTTONS];
  const hold = letGo();
  const mesh = clayButton(name, look, hold);
  return { mesh, size: { width: buttonWidth(name, look), height: 1 }, look, hold };
}

function shapeClay(): void {
  const stage = new Stage();
  const pieces: Piece[] = [];
  const add = (element: HTMLElement) => {
    const { mesh, size, look, hold } = shape(element.dataset.clay as string);
    const piece = new Piece(element, mesh, size, stage, hold);
    pieces.push(piece);
    if (!look) return;
    piece.listen();
    const name = element.dataset.clay as string;
    const shaped = new Map([[name, mesh]]);
    const relabel = (label: string) => {
      const next = shaped.get(label) ?? clayButton(label, { ...look, minWidth: size.width }, hold);
      shaped.set(label, next);
      piece.swap(next);
    };
    labels.set(element, relabel);
    // it may have been clicked before it was shaped
    if (element === sound && hasSound) relabel("sound off");
    let timer = 0;
    copied.set(element, () => {
      relabel("copied");
      clearTimeout(timer);
      timer = window.setTimeout(() => relabel(name), 1800);
    });
  };

  const film = find<HTMLElement>(".film");
  const frame = document.createElement("canvas");
  frame.setAttribute("aria-hidden", "true");
  film.append(frame);
  let drawn = "";
  const drawFrame = () => {
    const unit = Number.parseFloat(getComputedStyle(film).getPropertyValue("--frame"));
    const [width, height] = [film.clientWidth / unit, film.clientHeight / unit];
    const margin = 1.4;
    if (drawn === `${width} ${height}`) return;
    drawn = `${width} ${height}`;
    const scale = Math.min(Math.max(devicePixelRatio * 1.5, 2), 3);
    Object.assign(frame, {
      width: (width + margin) * unit * scale,
      height: (height + margin) * unit * scale,
    });
    frame.style.cssText = `width:${(width + margin) * unit}px;height:${(height + margin) * unit}px;left:${(-margin / 2) * unit}px;top:${(-margin / 2) * unit}px`;
    const radius = 0.2;
    const rolls = clayFrame(width - radius * 2, height - radius * 2, radius, [
      CLAY.blue,
      CLAY.yellow,
      CLAY.red,
      CLAY.green,
      CLAY.pink,
      CLAY.orange,
      CLAY.violet,
    ]);
    stage.draw(rolls, { width: width + margin, height: height + margin, tilt: 0, shadow: SHADOW }, frame);
    rolls.geometry.dispose();
    film.classList.add("ready");
  };
  let waiting = 0;
  addEventListener("resize", () => {
    clearTimeout(waiting);
    waiting = window.setTimeout(() => {
      for (const piece of pieces) piece.resize();
      drawFrame();
    }, 120);
  });

  // one piece a frame, so the page never freezes while they are shaped
  const waitingPieces = [...document.querySelectorAll<HTMLElement>("[data-clay]")];
  let last = -1;
  requestAnimationFrame(function tick(now) {
    requestAnimationFrame(tick);
    const next = waitingPieces.shift();
    if (next) {
      add(next);
      if (waitingPieces.length === 0) {
        drawFrame();
        reveal();
      }
    }
    const pose = Math.floor((now / 1000) * POSES);
    if (pose === last) return;
    const dt = last < 0 ? 0 : Math.min((pose - last) / POSES, 0.25);
    last = pose;
    for (const piece of pieces) piece.pose(dt);
  });
}

// without webgl the page keeps its plain buttons
try {
  shapeClay();
} catch (error) {
  console.error(error);
  reveal();
}
