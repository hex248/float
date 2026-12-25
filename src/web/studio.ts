import type { BufferGeometry, Material, Mesh } from "three";
import { buttonWidth, clayButton, clayWord } from "../clay/button.ts";
import { clayMesh, letGo } from "../clay/material.ts";
import { FLOAT } from "../clay/palette.ts";
import { Piece, POSES } from "../clay/piece.ts";
import { Stage } from "../clay/stage.ts";

export type Face = {
  label: string;
  color: string;
  ink: string;
  shadow: string;
  minWidth: number;
};
type Job = (stage: Stage) => void;

// shaping stops for the frame after this long, so the page never freezes
const BUDGET_MS = 8;
// longer while the loading screen covers it
const COVERED_BUDGET_MS = 30;
const LOGO = { width: 3, height: 1.1, scale: 0.62 };

export function disposeMesh({ geometry, material }: Mesh, keepsGeometry = false): void {
  if (!keepsGeometry) geometry.dispose();
  for (const entry of [material].flat() as Material[]) entry.dispose();
}

// shapes all the clay on the page with one renderer, a little in each frame
class Studio {
  // null once it turns out there is no webgl, and the page keeps its plain buttons
  private stage: Stage | null | undefined;
  private readonly jobs = new Map<object, Job>();
  private readonly pieces = new Set<Piece>();
  private isRunning = false;
  private lastPose = 0;

  // only the latest job of each owner is done
  enqueue(owner: object, job: Job): void {
    this.jobs.set(owner, job);
    this.run();
  }

  // nothing is waiting to be shaped
  get isSettled(): boolean {
    return this.jobs.size === 0;
  }

  cancel(owner: object): void {
    this.jobs.delete(owner);
  }

  add(piece: Piece): void {
    piece.onWake = () => this.run();
    this.pieces.add(piece);
  }

  remove(piece: Piece): void {
    this.pieces.delete(piece);
  }

  private open(): Stage | null {
    if (this.stage !== undefined) return this.stage;
    try {
      this.stage = new Stage();
    } catch (error) {
      console.warn(error);
      this.stage = null;
    }
    return this.stage;
  }

  // stops while everything is still
  private run(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastPose = Math.floor((performance.now() / 1000) * POSES);
    requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    const stage = this.open();
    if (!stage) {
      this.jobs.clear();
      this.isRunning = false;
      return;
    }
    const until = performance.now() + (document.getElementById("loading") ? COVERED_BUDGET_MS : BUDGET_MS);
    for (const [owner, job] of this.jobs) {
      this.jobs.delete(owner);
      job(stage);
      if (performance.now() > until) break;
    }
    const pose = Math.floor((now / 1000) * POSES);
    if (pose > this.lastPose) {
      const dt = Math.min((pose - this.lastPose) / POSES, 0.25);
      this.lastPose = pose;
      for (const piece of this.pieces) piece.pose(dt);
    }
    if (this.jobs.size > 0 || [...this.pieces].some((piece) => !piece.isStill)) {
      requestAnimationFrame(this.tick);
    } else {
      this.isRunning = false;
    }
  };
}

export const studio = new Studio();

// the same few words are used all over the page, so each is only shaped once
const shaped = new Map<string, BufferGeometry>();

function shape({ label, color, ink, minWidth }: Face, hold = letGo()): Mesh {
  const key = `${label} ${color} ${ink} ${minWidth}`;
  const known = shaped.get(key);
  if (known) return clayMesh(known, label, hold);
  const seed = [...label].reduce((sum, letter) => sum + letter.charCodeAt(0), 3) % 97;
  const mesh = clayButton(label, { color, ink, seed, minWidth }, hold);
  shaped.set(key, mesh.geometry);
  return mesh;
}

// a piece of clay that covers an element, and can change what it says
export class ClayCover {
  private piece: Piece | null = null;
  private mesh: Mesh | null = null;
  private readonly hold = letGo();

  constructor(
    private readonly element: HTMLElement,
    private readonly listener: HTMLElement | null,
  ) {}

  show(face: Face): void {
    studio.enqueue(this, (stage) => {
      const previous = this.mesh;
      this.mesh = shape(face, this.hold);
      if (this.piece) this.piece.swap(this.mesh, face.shadow);
      else {
        const size = { width: buttonWidth(face.label, face), height: 1 };
        this.piece = new Piece(this.element, this.mesh, size, stage, this.hold, face.shadow);
        if (this.listener) this.piece.listen(this.listener);
        studio.add(this.piece);
      }
      if (previous) disposeMesh(previous, true);
    });
  }

  // after its --unit has changed
  resize(): void {
    this.piece?.resize();
  }

  remove(): void {
    studio.cancel(this);
    if (this.piece) studio.remove(this.piece);
    if (this.mesh) disposeMesh(this.mesh, true);
  }
}

export function coverWithLogo(element: HTMLElement, shadow: string): () => void {
  const owner = {};
  studio.enqueue(owner, (stage) => {
    const mesh = clayWord("float", FLOAT, 5);
    mesh.scale.setScalar(LOGO.scale);
    element.querySelector("canvas")?.remove();
    new Piece(element, mesh, LOGO, stage, undefined, shadow);
    disposeMesh(mesh);
  });
  return () => studio.cancel(owner);
}
