import {
  Box3,
  type Group,
  Mesh,
  MOUSE,
  type Object3D,
  PerspectiveCamera,
  Ray,
  Scene,
  Sphere,
  SRGBColorSpace,
  TOUCH,
  Triangle,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Camera, Item, Lighting, ModelAnchor, SurfaceSample, Vec3 } from "../../core/schema.ts";
import { MAX_SAMPLES } from "../../core/surface.ts";
import { Highlighter } from "./highlighter.ts";
import { LightingRig } from "./lighting.ts";
import { type FileUrl, loadModel, meshName } from "./load.ts";
import { MESH_LAYER } from "./passes.ts";
import { type Hit, TrianglePicker } from "./picker.ts";

export type Position = { x: number; y: number };
export type ModelTool = "navigate" | ModelAnchor["tool"];
type ModelMark = { key: string; anchor: ModelAnchor };
type Surface = ModelAnchor["surfaces"][number];
// what samples refer to by index, added to as they are taken
type Shared = Pick<ModelAnchor, "surfaces" | "eyes">;

// across the shorter side, so a saved view shows the same things in a stage of another shape
const FIELD_OF_VIEW = 35;
const MARK_COLOR = "#ffd60a";
const ENOUGH_SAMPLES = 90;
const CAPTURE_SIZE = 1400;
// passed to the controls for a button that should do nothing
const NOTHING = null;

const round = (value: number) => Number(value.toPrecision(5));
const toVec3 = ({ x, y, z }: Vector3): Vec3 => [round(x), round(y), round(z)];

function triangleVertices({ mesh, triangle }: Hit): [number, number, number] {
  const { index } = mesh.geometry;
  const at = (corner: number) => (index ? index.getX(triangle * 3 + corner) : triangle * 3 + corner);
  return [at(0), at(1), at(2)];
}

function materialOf({ mesh, triangle }: Hit): string | null {
  if (!Array.isArray(mesh.material)) return mesh.material.name || null;
  const group = mesh.geometry.groups.find(
    ({ start, count }) => triangle * 3 >= start && triangle * 3 < start + count,
  );
  return mesh.material[group?.materialIndex ?? 0]?.name || null;
}

export class ModelViewer {
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FIELD_OF_VIEW);
  private readonly controls: OrbitControls;
  private readonly lights = new LightingRig(this.renderer, this.scene);
  private readonly picker = new TrianglePicker(this.renderer, this.scene);
  private readonly highlighter = new Highlighter(this.renderer, this.scene);
  private readonly bounds = new Sphere(new Vector3(), 1);
  private readonly observer: ResizeObserver;
  private meshes: Mesh[] = [];
  private model: Group | null = null;
  private lighting: Lighting = "studio";
  private view: Camera | null = null;
  private marks: ModelMark[] = [];
  private activeKey: string | null = null;
  private frame = 0;
  private isApplyingView = false;
  private isMoving = false;
  private isDisposed = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly onView: (view: Camera) => void,
    // runs after each drawn frame, to keep labels in place
    private readonly onDraw: () => void,
  ) {
    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    container.prepend(canvas);
    this.renderer.setPixelRatio(devicePixelRatio);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.autoClear = false;

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("change", () => {
      this.picker.invalidate();
      this.requestDraw();
      if (this.isApplyingView) return;
      this.view = this.currentView();
      this.onView(this.view);
    });
    this.controls.addEventListener("start", () => {
      this.isMoving = true;
    });
    this.controls.addEventListener("end", () => {
      this.isMoving = false;
      this.requestDraw();
    });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
  }

  async load(item: Item, fileUrl: FileUrl): Promise<void> {
    const model = await loadModel(item, fileUrl);
    if (this.isDisposed) return;
    this.model = model;
    this.scene.add(model);
    model.traverse((child: Object3D) => {
      if (child instanceof Mesh) this.meshes.push(child);
    });
    if (this.meshes.length === 0) throw new Error("There is nothing to show in it.");
    // precise, because skinned and rotated meshes have loose boxes
    new Box3().setFromObject(model, true).getBoundingSphere(this.bounds);
    if (!(this.bounds.radius > 0)) this.bounds.radius = 1;
    this.controls.minDistance = this.bounds.radius * 0.02;
    this.controls.maxDistance = this.bounds.radius * 40;
    for (const mesh of this.meshes) mesh.layers.enable(MESH_LAYER);
    this.picker.setMeshes(this.meshes);
    this.highlighter.setMeshes(this.meshes);
    this.lights.apply(this.lighting, this.bounds.center, this.bounds.radius);
    this.applyView();
  }

  setLighting(lighting: Lighting): void {
    this.lighting = lighting;
    if (!this.model) return;
    this.lights.apply(lighting, this.bounds.center, this.bounds.radius);
    this.requestDraw();
  }

  // null frames the whole model
  setView(view: Camera | null): void {
    if (view === this.view) return;
    this.view = view;
    this.applyView();
  }

  setTool(tool: ModelTool): void {
    const canDrag = tool === "navigate" || tool === "point";
    this.controls.mouseButtons = {
      LEFT: canDrag ? MOUSE.ROTATE : NOTHING,
      MIDDLE: MOUSE.PAN,
      RIGHT: canDrag ? MOUSE.PAN : MOUSE.ROTATE,
    };
    this.controls.touches = { ONE: canDrag ? TOUCH.ROTATE : NOTHING, TWO: TOUCH.DOLLY_PAN };
  }

  setMarks(marks: ModelMark[], activeKey: string | null): void {
    this.marks = marks;
    this.activeKey = activeKey;
    this.requestDraw();
  }

  private currentView(): Camera {
    return {
      position: toVec3(this.toFile(this.camera.position.clone())),
      target: toVec3(this.toFile(this.controls.target.clone())),
    };
  }

  private applyView(): void {
    if (!this.model) return;
    this.isApplyingView = true;
    if (this.view) {
      this.camera.position.copy(this.toWorld(this.view.position));
      this.controls.target.copy(this.toWorld(this.view.target));
    } else {
      const { center, radius } = this.bounds;
      const distance = (radius * 1.05) / Math.sin((FIELD_OF_VIEW * Math.PI) / 360);
      this.camera.position.set(0.45, 0.32, 1).setLength(distance).add(center);
      this.controls.target.copy(center);
    }
    this.controls.update();
    this.isApplyingView = false;
    this.picker.invalidate();
    this.requestDraw();
  }

  private get size(): { width: number; height: number } {
    return { width: this.container.clientWidth, height: this.container.clientHeight };
  }

  private resize(): void {
    const { width, height } = this.size;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    const shorter = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
    this.camera.fov = (Math.atan(shorter / Math.min(this.camera.aspect, 1)) * 360) / Math.PI;
    this.camera.updateProjectionMatrix();
    this.picker.invalidate();
    if (!this.view) this.applyView();
    // resizing clears the canvas, so waiting for the next frame would flicker
    this.draw();
  }

  private requestDraw(): void {
    if (this.frame || this.isDisposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    if (!this.model || this.isDisposed) return;
    this.render(this.marks, this.activeKey);
    this.onDraw();
  }

  private render(marks: ModelMark[], activeKey: string | null): void {
    this.updateClipping();
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    for (const { key, anchor } of marks) this.drawMark(anchor, key === activeKey);
  }

  private updateClipping(): void {
    const { center, radius } = this.bounds;
    const distance = this.camera.position.distanceTo(center);
    this.camera.near = Math.max(distance - radius * 1.1, radius * 0.002);
    this.camera.far = distance + radius * 1.1;
    this.camera.updateProjectionMatrix();
  }

  // --- finding surfaces

  private rayAt({ x, y }: Position): Ray {
    const { width, height } = this.size;
    this.camera.updateMatrixWorld();
    const pointer = new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2);
    const origin = new Vector3().setFromMatrixPosition(this.camera.matrixWorld);
    const direction = new Vector3(pointer.x, pointer.y, 0.5).unproject(this.camera).sub(origin).normalize();
    return new Ray(origin, direction);
  }

  private hitAt(position: Position): Hit | null {
    const { width, height } = this.size;
    this.updateClipping();
    return this.picker.pick(this.camera, width, height, position.x, position.y);
  }

  // `spacing` is the distance between neighbouring samples in pixels, which decides how much each one covers
  private sampleAt(position: Position, spacing: number, shared: Shared): SurfaceSample | null {
    const hit = this.hitAt(position);
    if (!hit || !this.model) return null;
    const ray = this.rayAt(position);
    const vertices = triangleVertices(hit);
    const [a, b, c] = vertices.map((vertex) =>
      hit.mesh.getVertexPosition(vertex, new Vector3()).applyMatrix4(hit.mesh.matrixWorld),
    ) as [Vector3, Vector3, Vector3];
    const triangle = new Triangle(a, b, c);
    const point =
      ray.intersectTriangle(a, b, c, false, new Vector3()) ??
      triangle.closestPointToPoint(
        ray.closestPointToPoint(triangle.getMidpoint(new Vector3()), new Vector3()),
        new Vector3(),
      );
    const normal = triangle.getNormal(new Vector3());
    if (normal.dot(ray.direction) > 0) normal.negate();

    const coordinates = hit.mesh.geometry.getAttribute("uv");
    const weights = triangle.getBarycoord(point, new Vector3());
    let uv: SurfaceSample["uv"] = null;
    if (coordinates && weights) {
      const mixed = new Vector2();
      vertices.forEach((vertex, corner) => {
        const corners = new Vector2(coordinates.getX(vertex), coordinates.getY(vertex));
        mixed.addScaledVector(corners, weights.getComponent(corner));
      });
      uv = [round(mixed.x), round(mixed.y)];
    }

    const node = this.meshes.indexOf(hit.mesh);
    const surface: Surface = {
      node,
      mesh: meshName(hit.mesh, node).slice(0, 300),
      material: materialOf(hit),
    };
    const { surfaces, eyes } = shared;
    let surfaceIndex = surfaces.findIndex(
      (entry) => entry.node === surface.node && entry.material === surface.material,
    );
    if (surfaceIndex < 0) surfaceIndex = surfaces.push(surface) - 1;

    const pixel =
      (2 * Math.tan((this.camera.fov * Math.PI) / 360) * point.distanceTo(ray.origin)) / this.size.height;
    const eye = toVec3(this.toFile(ray.origin.clone()));
    let eyeIndex = eyes.findIndex((entry) => entry.every((value, axis) => value === eye[axis]));
    if (eyeIndex < 0) eyeIndex = eyes.push(eye) - 1;
    const toFile = this.model.matrixWorld.clone().invert();
    return {
      surface: surfaceIndex,
      triangle: hit.triangle,
      position: toVec3(point.applyMatrix4(toFile)),
      normal: toVec3(normal.transformDirection(toFile)),
      uv,
      // reaches the corners of its square of screen
      size: round(pixel * spacing * 0.9),
      eye: eyeIndex,
    };
  }

  private createAnchor(tool: ModelAnchor["tool"], shared: Shared, samples: SurfaceSample[]): ModelAnchor {
    return { kind: "model", tool, ...shared, samples, camera: this.currentView(), lighting: this.lighting };
  }

  markPoint(position: Position): ModelAnchor | null {
    const shared: Shared = { surfaces: [], eyes: [] };
    const sample = this.sampleAt(position, 8, shared);
    return sample && this.createAnchor("point", shared, [sample]);
  }

  // `contains` says whether a pixel is inside what was drawn. the brush can add to an earlier stroke
  markArea(
    tool: "rect" | "lasso" | "brush",
    drawn: { from: Position; to: Position; contains: (position: Position) => boolean },
    earlier: ModelAnchor | null,
  ): ModelAnchor | null {
    const width = drawn.to.x - drawn.from.x;
    const height = drawn.to.y - drawn.from.y;
    const spots = (spacing: number) => {
      const found: Position[] = [];
      for (let y = drawn.from.y + spacing / 2; y < drawn.to.y; y += spacing) {
        for (let x = drawn.from.x + spacing / 2; x < drawn.to.x; x += spacing) {
          if (drawn.contains({ x, y }) && this.hitAt({ x, y })) found.push({ x, y });
        }
      }
      return found;
    };
    // thin or mostly empty selections need a finer grid to be covered
    let spacing = Math.max(Math.sqrt((width * height) / ENOUGH_SAMPLES), 1.5);
    let positions = spots(spacing);
    while (positions.length < ENOUGH_SAMPLES && spacing > 1.5) {
      spacing = Math.max(spacing / 1.3, 1.5);
      positions = spots(spacing);
    }

    const shared = { surfaces: [...(earlier?.surfaces ?? [])], eyes: [...(earlier?.eyes ?? [])] };
    const samples = positions.flatMap((position) => this.sampleAt(position, spacing, shared) ?? []);
    if (samples.length === 0) return null;
    let all = [...(earlier?.samples ?? []), ...samples];
    while (all.length > MAX_SAMPLES) {
      all = all
        .filter((_, index) => index % 2 === 0)
        .map((sample) => ({ ...sample, size: sample.size * 1.4 }));
    }
    return this.createAnchor(tool, shared, all);
  }

  orbitAround(position: Position): void {
    const sample = this.sampleAt(position, 1, { surfaces: [], eyes: [] });
    if (!sample || !this.model) return;
    this.controls.target.copy(this.toWorld(sample.position));
    this.controls.update();
  }

  // --- marks

  private toFile(world: Vector3): Vector3 {
    return this.model ? world.applyMatrix4(this.model.matrixWorld.clone().invert()) : world;
  }

  private toWorld(position: Vec3): Vector3 {
    const world = new Vector3(...position);
    return this.model ? world.applyMatrix4(this.model.matrixWorld) : world;
  }

  // where a spot on the model is on screen, and whether something is in front of it. that second part is null
  // while the camera is moving, as it is too slow to work out for every frame
  locate(position: Vec3): Position & { isHidden: boolean | null } {
    const { width, height } = this.size;
    const world = this.toWorld(position);
    const projected = world.clone().project(this.camera);
    const x = ((projected.x + 1) / 2) * width;
    const y = ((1 - projected.y) / 2) * height;
    if (projected.z > 1 || projected.z < -1) return { x, y, isHidden: true };
    if (this.isMoving) return { x, y, isHidden: null };
    const inFront = this.sampleAt({ x, y }, 1, { surfaces: [], eyes: [] });
    if (!inFront) return { x, y, isHidden: false };
    const depth = (point: Vector3) => point.distanceTo(this.camera.position);
    const isHidden = depth(this.toWorld(inFront.position)) < depth(world) - this.bounds.radius * 0.015;
    return { x, y, isHidden };
  }

  private drawMark(anchor: ModelAnchor, isActive: boolean): void {
    if (!this.model || anchor.tool === "point") return;
    const { matrixWorld } = this.model;
    const eyes = anchor.eyes.map((eye) => this.toWorld(eye).toArray());
    const spots = anchor.samples.map(({ position, normal, eye, size }) => ({
      position: this.toWorld(position).toArray(),
      normal: new Vector3(...normal).transformDirection(matrixWorld).toArray(),
      eye: eyes[eye] ?? this.camera.position.toArray(),
      size,
    }));
    this.highlighter.draw(this.camera, spots, isActive ? 0.55 : 0.35);
  }

  // what the user sees now, with only this one mark on it
  async capture(anchor: ModelAnchor): Promise<Blob> {
    const { width, height } = this.size;
    const ratio = Math.min(Math.max(CAPTURE_SIZE / Math.max(width, height), 1), 2);
    const picture = document.createElement("canvas");
    this.renderer.setPixelRatio(ratio);
    this.render([{ key: "capture", anchor }], "capture");
    const canvas = this.renderer.domElement;
    picture.width = canvas.width;
    picture.height = canvas.height;
    const context = picture.getContext("2d");
    // has to happen before the browser gets a chance to clear the canvas
    context?.drawImage(canvas, 0, 0);
    this.renderer.setPixelRatio(devicePixelRatio);
    this.draw();

    const [first] = anchor.samples;
    if (context && first && anchor.tool === "point") {
      const { x, y } = this.locate(first.position);
      context.beginPath();
      context.arc(x * ratio, y * ratio, 14, 0, Math.PI * 2);
      for (const [color, lineWidth] of [
        ["#000000", 6],
        [MARK_COLOR, 3],
      ] as const) {
        context.strokeStyle = color;
        context.lineWidth = lineWidth;
        context.stroke();
      }
    }
    return new Promise((resolve, reject) => {
      picture.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not capture the model"))));
    });
  }

  dispose(): void {
    this.isDisposed = true;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.picker.dispose();
    this.highlighter.dispose();
    this.lights.dispose();
    for (const { geometry, material } of this.meshes) {
      geometry.dispose();
      for (const entry of [material].flat()) entry.dispose();
    }
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
