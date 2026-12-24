import {
  type AnimationAction,
  type AnimationClip,
  AnimationMixer,
  type Mesh,
  type Object3D,
  SkinnedMesh,
  type Vector3,
} from "three";
import type { Corners } from "./rest.ts";

export type ClipInfo = { name: string; duration: number };

// shows a model at any moment of one of its clips
export class Animator {
  readonly clips: ClipInfo[];
  private readonly mixer: AnimationMixer;
  private readonly byName = new Map<string, AnimationClip>();
  private action: AnimationAction | null = null;
  private posed = "";

  constructor(private readonly model: Object3D) {
    this.mixer = new AnimationMixer(model);
    model.animations.forEach((clip, index) => {
      if (clip.tracks.length === 0 || clip.duration <= 0) return;
      let name = clip.name || `animation ${index}`;
      if (this.byName.has(name)) name = `${name} (${index})`;
      this.byName.set(name.slice(0, 300), clip);
    });
    this.clips = [...this.byName].map(([name, { duration }]) => ({ name, duration }));
  }

  // null is the rest pose. returns whether anything moved
  pose(name: string | null, time: number): boolean {
    const clip = name === null ? undefined : this.byName.get(name);
    const key = clip ? `${time} ${name}` : "";
    if (key === this.posed) return false;
    this.posed = key;
    if (this.action?.getClip() !== clip) {
      this.action?.stop();
      this.action = clip ? this.mixer.clipAction(clip).play() : null;
    }
    if (this.action && clip) {
      this.action.time = Math.min(time, clip.duration);
      this.mixer.update(0);
    }
    this.model.updateMatrixWorld(true);
    return true;
  }
}

// the bone that moves a spot the most. meshes without a skeleton have none
export function strongestBone(mesh: Mesh, corners: Corners, weights: Vector3): string | null {
  if (!(mesh instanceof SkinnedMesh)) return null;
  const indices = mesh.geometry.getAttribute("skinIndex");
  const strengths = mesh.geometry.getAttribute("skinWeight");
  const totals = new Map<number, number>();
  corners.forEach((vertex, corner) => {
    for (let slot = 0; slot < 4; slot++) {
      const bone = indices.getComponent(vertex, slot);
      const strength = strengths.getComponent(vertex, slot) * weights.getComponent(corner);
      totals.set(bone, (totals.get(bone) ?? 0) + strength);
    }
  });
  const [strongest] = [...totals].sort((a, b) => b[1] - a[1]);
  const bone = strongest && mesh.skeleton.bones[strongest[0]];
  if (!bone) return null;
  const { name } = bone.userData;
  return ((typeof name === "string" && name) || bone.name).slice(0, 300) || null;
}
