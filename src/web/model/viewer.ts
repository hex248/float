import {
  Box3,
  type Group,
  Mesh,
  MOUSE,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Sphere,
  SRGBColorSpace,
  TOUCH,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Camera, Item, Lighting, ModelAnchor, SurfaceSample, Tuning, Vec3 } from "../../core/schema.ts";
import { findCenter, MAX_SAMPLES } from "../../core/surface.ts";
import { Animator, type ClipInfo, strongestBone } from "./animation.ts";
import { Highlighter } from "./highlighter.ts";
import { LightingRig } from "./lighting.ts";
import { createManager, type FileUrl, loadModel, meshName } from "./load.ts";
import { MESH_LAYER } from "./passes.ts";
import { type Hit, TrianglePicker } from "./picker.ts";
import { type Corners, pointOn, posedTriangle, RestPose, rotationBetween } from "./rest.ts";
import { createAutomaticValues, readShaderError, ShaderError, ShaderSet, usesTime } from "./shaders.ts";

export type Position = { x: number; y: number };
export type ModelTool = "navigate" | ModelAnchor["tool"];
type ModelMark = { key: string; anchor: ModelAnchor };
type Surface = ModelAnchor["surfaces"][number];
// what samples refer to by index, added to as they are taken
type Shared = Pick<ModelAnchor, "surfaces" | "eyes">;
// what is playing. a null clip is the rest pose
export type Moment = { read: () => number; isPlaying: boolean; clip: string | null };

// across the shorter side, so a saved view shows the same things in a stage of another shape
const FIELD_OF_VIEW = 35;
const MARK_COLOR = "#ffd60a";
const ENOUGH_SAMPLES = 90;
const CAPTURE_SIZE = 1400;
const CLIP_CHECKS = 5;
// passed to the controls for a button that should do nothing
const NOTHING = null;

const round = (value: number) => Number(value.toPrecision(5));
const toVec3 = ({ x, y, z }: Vector3): Vec3 => [round(x), round(y), round(z)];

function triangleVertices({ mesh, triangle }: Pick<Hit, "mesh" | "triangle">): Corners {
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
  private item: Item | null = null;
  private model: Group | null = null;
  private lighting: Lighting = "studio";
  private view: Camera | null = null;
  private marks: ModelMark[] = [];
  private activeKey: string | null = null;
  private frame = 0;
  private isApplyingView = false;
  private isMoving = false;
  private isDisposed = false;
  private readonly automatic = createAutomaticValues();
  private shaders: ShaderSet | null = null;
  private shaderError: string | null = null;
  private hasTime = false;
  private rest = new RestPose([]);
  private animator: Animator | null = null;
  private moment: Moment = { read: () => 0, isPlaying: false, clip: null };
  private tuning: Tuning[] = [];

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
    this.renderer.debug.onShaderError = (gl, _program, vertex, fragment) => {
      this.shaderError ??= readShaderError(gl, [
        ["vertex", vertex],
        ["fragment", fragment],
      ]);
    };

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

  async load(item: Item, fileUrl: FileUrl): Promise<ClipInfo[]> {
    const manager = createManager(item, fileUrl);
    const [model, shaders] = await Promise.all([
      loadModel(item, fileUrl, manager),
      ShaderSet.load(item, fileUrl, manager, this.automatic),
    ]);
    if (this.isDisposed) {
      shaders.dispose();
      return [];
    }
    this.shaders = shaders;
    this.hasTime = usesTime(item);
    shaders.apply(model);
    shaders.tune(item, this.tuning);
    this.item = item;
    this.model = model;
    this.scene.add(model);
    model.traverse((child: Object3D) => {
      if (child instanceof Mesh) this.meshes.push(child);
    });
    if (this.meshes.length === 0) throw new Error("There is nothing to show in it.");
    this.rest = new RestPose(this.meshes);
    this.animator = new Animator(model);
    this.measure(model, this.animator);
    this.controls.minDistance = this.bounds.radius * 0.02;
    this.controls.maxDistance = this.bounds.radius * 40;
    for (const mesh of this.meshes) {
      mesh.layers.enable(MESH_LAYER);
      // three.js only measures a mesh once, and would hide it when an animation moves it away from there
      if (this.animator.clips.length > 0) mesh.frustumCulled = false;
    }
    this.picker.setMeshes(this.meshes);
    this.highlighter.setMeshes(this.meshes, this.rest);
    this.setLighting(this.lighting);
    this.applyView();
    this.draw();
    if (this.shaderError) throw new ShaderError(this.shaderError);
    return this.animator.clips;
  }

  // includes everywhere that the first clip goes, so that it does not walk out of view
  private measure(model: Group, animator: Animator): void {
    // precise, because skinned and rotated meshes have loose boxes
    const box = new Box3().setFromObject(model, true);
    const [clip] = animator.clips;
    for (let step = 0; clip && step < CLIP_CHECKS; step++) {
      animator.pose(clip.name, (clip.duration * step) / CLIP_CHECKS);
      box.union(new Box3().setFromObject(model, true));
    }
    animator.pose(null, 0);
    box.getBoundingSphere(this.bounds);
    if (!(this.bounds.radius > 0)) this.bounds.radius = 1;
  }

  setTuning(tuning: Tuning[]): void {
    this.tuning = tuning;
    if (this.item) this.shaders?.tune(this.item, tuning);
    this.picker.invalidate();
    this.requestDraw();
  }

  setMoment(moment: Moment): void {
    this.moment = moment;
    this.requestDraw();
  }

  // the moment that is on screen
  get time(): number {
    return this.automatic.time.value;
  }

  private get isAnimating(): boolean {
    return this.moment.isPlaying && (this.hasTime || this.moment.clip !== null);
  }

  private get isDisplaced(): boolean {
    return this.item?.shaders.some(({ vertex }) => vertex) ?? false;
  }

  // the colour of the page behind the model
  setBackdrop(color: string): void {
    this.lights.backdrop = color;
    this.setLighting(this.lighting);
  }

  setLighting(lighting: Lighting): void {
    this.lighting = lighting;
    if (!this.model) return;
    this.lights.apply(lighting, this.bounds.center, this.bounds.radius);
    const light = this.lights.describe(lighting);
    this.automatic.sunDirection.value.copy(light.sunDirection);
    this.automatic.sunColor.value.copy(light.sunColor);
    this.automatic.ambientColor.value.copy(light.ambientColor);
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
    // only moves on here, so a mark and its picture show the same moment
    const time = this.hasTime || this.moment.clip !== null ? this.moment.read() : 0;
    const isPosed = this.animator?.pose(this.moment.clip, time);
    if (isPosed || time !== this.automatic.time.value) {
      this.automatic.time.value = time;
      this.picker.invalidate();
    }
    this.render(this.marks, this.activeKey);
    this.onDraw();
    if (this.isAnimating) this.requestDraw();
  }

  private render(marks: ModelMark[], activeKey: string | null): void {
    this.updateClipping();
    this.renderer.clear();
    this.renderer.getDrawingBufferSize(this.automatic.resolution.value);
    this.renderer.render(this.scene, this.camera);
    for (const { key, anchor } of marks) this.drawMark(anchor, key === activeKey);
  }

  private updateClipping(): void {
    const { center, radius } = this.bounds;
    const distance = this.camera.position.distanceTo(center);
    // shaders and other clips can move the surface out past the bounds
    const reach = radius * (this.isDisplaced || this.animator?.clips.length ? 4 : 1.1);
    this.camera.near = Math.max(distance - reach, radius * 0.002);
    this.camera.far = distance + reach;
    this.camera.updateProjectionMatrix();
  }

  // --- finding surfaces

  private hitAt(position: Position): Hit | null {
    const { width, height } = this.size;
    this.updateClipping();
    return this.picker.pick(this.camera, width, height, position.x, position.y);
  }

  // `spacing` is the distance between neighbouring samples in pixels, which decides how much each one covers
  private sampleAt(position: Position, spacing: number, shared: Shared): SurfaceSample | null {
    const hit = this.hitAt(position);
    if (!hit || !this.model) return null;
    const vertices = triangleVertices(hit);
    const { weights } = hit;
    // marks are kept as they would be in the rest pose, which is the same whenever they were made
    const triangle = this.rest.triangle(hit.mesh, vertices);
    const posed = posedTriangle(hit.mesh, vertices);
    const point = pointOn(triangle, weights);
    const normal = triangle.getNormal(new Vector3());
    if (!hit.isFront) normal.negate();

    const coordinates = hit.mesh.geometry.getAttribute("uv");
    let uv: SurfaceSample["uv"] = null;
    if (coordinates) {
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
      (2 * Math.tan((this.camera.fov * Math.PI) / 360) * hit.shown.distanceTo(this.camera.position)) /
      this.size.height;
    const sight = this.camera.position.clone().sub(pointOn(posed, weights));
    const isPosed = !posed.equals(triangle);
    if (isPosed) sight.applyMatrix4(rotationBetween(posed, triangle));
    const eye = toVec3(this.toFile(isPosed ? sight.add(point) : this.camera.position.clone()));
    let eyeIndex = eyes.findIndex((entry) => entry.every((value, axis) => value === eye[axis]));
    if (eyeIndex < 0) eyeIndex = eyes.push(eye) - 1;
    // reaches the corners of its square of screen
    const stretch = Math.sqrt(triangle.getArea() / Math.max(posed.getArea(), Number.EPSILON));
    const size = pixel * spacing * 0.9 * (isPosed ? Math.min(stretch, 100) : 1);
    // reading the depth back is not exact, so only a real move counts
    const isMoved = hit.shown.distanceTo(point) > Math.max(pixel * 4, this.bounds.radius * 0.002);
    const toFile = this.model.matrixWorld.clone().invert();
    return {
      surface: surfaceIndex,
      triangle: hit.triangle,
      position: toVec3(point.applyMatrix4(toFile)),
      normal: toVec3(normal.transformDirection(toFile)),
      uv,
      shown: isMoved ? toVec3(this.toFile(hit.shown.clone())) : null,
      size: round(size),
      eye: eyeIndex,
    };
  }

  private createAnchor(tool: ModelAnchor["tool"], shared: Shared, samples: SurfaceSample[]): ModelAnchor {
    const center = findCenter(samples);
    const spot = center && this.findSpot(shared, center);
    return {
      kind: "model",
      tool,
      ...shared,
      samples,
      bone: spot ? strongestBone(spot.mesh, triangleVertices(spot), spot.weights) : null,
      camera: this.currentView(),
      lighting: this.lighting,
      time: this.hasTime ? this.automatic.time.value : null,
    };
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
    const hit = this.hitAt(position);
    if (!hit) return;
    this.controls.target.copy(hit.shown);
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
  locate(anchor: ModelAnchor, sample: SurfaceSample): Position & { isHidden: boolean | null } {
    const { width, height } = this.size;
    const isBusy = this.isMoving || this.isAnimating;
    const spot = this.findSpot(anchor, sample);
    const found = !isBusy && this.isDisplaced && spot && this.picker.find(this.camera, width, height, spot);
    if (found) return { ...found, isHidden: false };
    const isAnimated = this.animator !== null && this.animator.clips.length > 0;
    const world =
      spot && (isAnimated || !this.isDisplaced)
        ? pointOn(posedTriangle(spot.mesh, triangleVertices(spot)), spot.weights)
        : this.toWorld(sample.shown ?? sample.position);
    const projected = world.clone().project(this.camera);
    const x = ((projected.x + 1) / 2) * width;
    const y = ((1 - projected.y) / 2) * height;
    if (projected.z > 1 || projected.z < -1) return { x, y, isHidden: true };
    if (isBusy) return { x, y, isHidden: null };
    const inFront = this.hitAt({ x, y });
    if (!inFront) return { x, y, isHidden: false };
    const depth = (point: Vector3) => point.distanceTo(this.camera.position);
    const isHidden = depth(inFront.shown) < depth(world) - this.bounds.radius * 0.015;
    return { x, y, isHidden };
  }

  // which part of the surface a sample is on, as a slider or the time may have moved it since it was marked
  private findSpot(
    { surfaces }: Shared,
    { surface, triangle, position }: SurfaceSample,
  ): Pick<Hit, "mesh" | "triangle" | "weights"> | null {
    const mesh = this.meshes[surfaces[surface]?.node ?? -1];
    if (!mesh) return null;
    const weights = this.rest
      .triangle(mesh, triangleVertices({ mesh, triangle }))
      .getBarycoord(this.toWorld(position), new Vector3());
    return weights && { mesh, triangle, weights };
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
  async capture(anchor: ModelAnchor | null): Promise<Blob> {
    const { width, height } = this.size;
    const ratio = Math.min(Math.max(CAPTURE_SIZE / Math.max(width, height), 1), 2);
    const picture = document.createElement("canvas");
    this.renderer.setPixelRatio(ratio);
    this.render(anchor ? [{ key: "capture", anchor }] : [], "capture");
    const canvas = this.renderer.domElement;
    picture.width = canvas.width;
    picture.height = canvas.height;
    const context = picture.getContext("2d");
    // has to happen before the browser gets a chance to clear the canvas
    context?.drawImage(canvas, 0, 0);
    this.renderer.setPixelRatio(devicePixelRatio);
    this.draw();

    const [first] = anchor?.samples ?? [];
    if (context && first && anchor?.tool === "point") {
      const { x, y } = this.locate(anchor, first);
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
    this.shaders?.dispose();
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
