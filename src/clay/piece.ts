import type { Mesh } from "three";
import type { Hold } from "./material.ts";
import { SHADOW } from "./palette.ts";
import type { Stage } from "./stage.ts";

// clay moves in held poses, like stop motion. everything else on the page stays smooth
export const POSES = 12;
// room around the clay for its shadow
const MARGIN = 0.45;
const TILT = -0.3;
const PRINT_SIZE = 0.4;
const PRINT_DEPTH = 0.2;
const PRINT_LASTS = 5;

type Size = { width: number; height: number };

// one piece of clay standing in for an element of the page
export class Piece {
  private readonly canvas = document.createElement("canvas");
  private readonly print = { x: 0, y: 0, depth: 0 };
  private squash = 0;
  private speed = 0;
  private isHeld = false;
  private isHovered = false;
  private isResting = false;
  // called when there is something to pose again
  onWake = () => {};

  constructor(
    private readonly element: HTMLElement,
    private mesh: Mesh,
    private readonly size: Size,
    private readonly stage: Stage,
    private readonly hold?: Hold,
    private shadow: string = SHADOW,
  ) {
    this.canvas.setAttribute("aria-hidden", "true");
    element.append(this.canvas);
    this.resize();
    // already drawn, so there is nothing to do until it is touched
    this.isResting = true;
    element.classList.add("ready");
  }

  resize(): void {
    const unit = Number.parseFloat(getComputedStyle(this.element).getPropertyValue("--unit"));
    const [width, height] = [this.size.width + MARGIN * 2, this.size.height + MARGIN * 2];
    this.element.style.width = `${this.size.width * unit}px`;
    this.element.style.padding = "0";
    this.canvas.style.width = `${width * unit}px`;
    this.canvas.style.height = `${height * unit}px`;
    // drawn larger than shown, which smooths the edges of small letters
    const scale = Math.max(devicePixelRatio * 1.5, 2);
    this.canvas.width = Math.round(width * unit * scale);
    this.canvas.height = Math.round(height * unit * scale);
    this.isResting = false;
    this.draw();
  }

  swap(mesh: Mesh, shadow = this.shadow): void {
    this.mesh = mesh;
    this.shadow = shadow;
    this.wake();
  }

  get isStill(): boolean {
    return this.isResting;
  }

  private wake(): void {
    this.isResting = false;
    this.onWake();
  }

  // a larger element can do the listening, such as the button this is part of
  listen(target = this.element): void {
    target.addEventListener("pointerenter", () => this.move({ isHovered: true }));
    target.addEventListener("pointerleave", () => this.move({ isHovered: false, isHeld: false }));
    target.addEventListener("pointerup", () => this.move({ isHeld: false }));
    target.addEventListener("pointercancel", () => this.move({ isHeld: false }));
    target.addEventListener("pointerdown", (event) => {
      const box = this.element.getBoundingClientRect();
      const [x, y] = [
        (event.clientX - box.left) / box.width - 0.5,
        0.5 - (event.clientY - box.top) / box.height,
      ];
      Object.assign(this.print, { x: x * this.size.width, y: y * this.size.height * 0.8 });
      this.move({ isHeld: true });
    });
    // pressing a key squeezes the middle
    target.addEventListener("keydown", (event) => {
      if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
      Object.assign(this.print, { x: 0, y: 0 });
      this.move({ isHeld: true });
      setTimeout(() => this.move({ isHeld: false }), 160);
    });
  }

  private move(change: { isHeld?: boolean; isHovered?: boolean }): void {
    if (change.isHeld !== undefined) this.isHeld = change.isHeld;
    if (change.isHovered !== undefined) this.isHovered = change.isHovered;
    this.wake();
  }

  pose(dt: number): void {
    if (this.isResting) return;
    const target = this.isHeld ? 0.8 : this.isHovered ? -0.35 : 0;
    // small steps, as a spring this stiff is unstable at 12 a second
    for (let left = dt; left > 0; left -= 1 / 120) {
      this.speed += ((target - this.squash) * 210 - this.speed * 15) / 120;
      this.squash += this.speed / 120;
    }
    // the print goes in at once and is smoothed out slowly
    this.print.depth = this.isHeld
      ? PRINT_DEPTH
      : Math.max(this.print.depth - (PRINT_DEPTH / PRINT_LASTS) * dt, 0);
    const isStill = Math.abs(this.speed) < 0.01 && Math.abs(target - this.squash) < 0.005;
    if (isStill && !this.isHeld && this.print.depth === 0) {
      this.squash = target;
      this.isResting = true;
    }
    if (this.hold) {
      this.hold.press.value.set(this.print.x, this.print.y, PRINT_SIZE, this.print.depth);
      this.hold.squash.value = this.squash;
    }
    this.draw();
  }

  draw(): void {
    const [width, height] = [this.size.width + MARGIN * 2, this.size.height + MARGIN * 2];
    this.stage.draw(this.mesh, { width, height, tilt: TILT, shadow: this.shadow }, this.canvas);
  }
}
