import {
  DataTexture,
  FloatType,
  type Material,
  type Matrix4,
  type Mesh,
  type PerspectiveCamera,
  RGBAFormat,
  type Scene,
  type WebGLRenderer,
} from "three";
import { MAX_SAMPLES } from "../../core/surface.ts";
import { createStandIn, renderStandIns, type StandIn } from "./passes.ts";
import { REST_ATTRIBUTE, type RestPose } from "./rest.ts";

type Triple = [number, number, number];
// all in world coordinates, with the model in its rest pose. `eye` is where the camera was when this spot was marked
export type Spot = { position: Triple; normal: Triple; eye: Triple; size: number };

// each spot covers what its patch of screen covered when it was marked, so slanted surfaces have no gaps
const FRAGMENT = `
  vec3 facing = normalize(cross(dFdx(vMarkPosition), dFdy(vMarkPosition)));
  bool isMarked = false;
  for (int index = 0; index < markCount; index++) {
    vec4 spot = texelFetch(markSpots, ivec2(index, 0), 0);
    vec3 normal = texelFetch(markSpots, ivec2(index, 1), 0).xyz;
    vec3 offset = vMarkPosition - spot.xyz;
    if (dot(facing, normal) < 0.15 || abs(dot(offset, normal)) > spot.w * 1.5) continue;
    vec3 sight = normalize(spot.xyz - texelFetch(markSpots, ivec2(index, 2), 0).xyz);
    vec3 across = offset - dot(offset, sight) * sight;
    if (length(across) < spot.w && length(offset) < spot.w * 10.0) {
      isMarked = true;
      break;
    }
  }
  if (!isMarked) discard;
  gl_FragColor = vec4(1.0, 0.84, 0.04, markOpacity);`;

// tints the model's own surface, so a mark bends with it and never hangs over an edge
export class Highlighter {
  private standIns: StandIn[] = [];
  private readonly data = new Float32Array(MAX_SAMPLES * 3 * 4);
  private readonly spots = new DataTexture(this.data, MAX_SAMPLES, 3, RGBAFormat, FloatType);
  private readonly uniforms = {
    markSpots: { value: this.spots },
    markCount: { value: 0 },
    markOpacity: { value: 0 },
  };

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {}

  setMeshes(meshes: Mesh[], rest: RestPose): void {
    this.standIns = meshes.map((mesh) => ({
      mesh,
      materials: [mesh.material].flat().map((material) => this.createMaterial(material, rest.matrixOf(mesh))),
    }));
  }

  private createMaterial(source: Material, restMatrix: Matrix4): Material {
    return createStandIn(source, {
      name: "float-highlight",
      parameters: {
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      },
      uniforms: { ...this.uniforms, floatRestMatrix: { value: restMatrix } },
      vertex: {
        head: `attribute vec3 ${REST_ATTRIBUTE};\nuniform mat4 floatRestMatrix;\nvarying vec3 vMarkPosition;`,
        body: `  vMarkPosition = (floatRestMatrix * vec4(${REST_ATTRIBUTE}, 1.0)).xyz;`,
      },
      fragment: {
        head: `uniform highp sampler2D markSpots;
          uniform int markCount;
          uniform float markOpacity;
          varying vec3 vMarkPosition;`,
        body: FRAGMENT,
      },
    });
  }

  draw(camera: PerspectiveCamera, spots: Spot[], opacity: number): void {
    spots.slice(0, MAX_SAMPLES).forEach(({ position, normal, eye, size }, index) => {
      this.data.set([...position, size], index * 4);
      this.data.set(normal, (MAX_SAMPLES + index) * 4);
      this.data.set(eye, (MAX_SAMPLES * 2 + index) * 4);
    });
    this.spots.needsUpdate = true;
    this.uniforms.markCount.value = Math.min(spots.length, MAX_SAMPLES);
    this.uniforms.markOpacity.value = opacity;
    renderStandIns(this.renderer, this.scene, camera, this.standIns);
  }

  dispose(): void {
    this.spots.dispose();
    for (const material of this.standIns.flatMap(({ materials }) => materials)) material.dispose();
  }
}
