import {
  type BufferGeometry,
  type Material,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  type Texture,
  Vector4,
} from "three";
import { grainTexture } from "./grain.ts";

// how thick a pill is
export const THICKNESS = 0.36;

// how a piece is being handled. squash is above 0 when flattened and below when swollen
export type Hold = { press: { value: Vector4 }; squash: { value: number } };
export const letGo = (): Hold => ({ press: { value: new Vector4(0, 0, 1, 0) }, squash: { value: 0 } });

// moves everything the way a thumb would: down under it, and outwards all round. done on the graphics
// card, so nothing is rebuilt while it moves
const HANDLING = `
uniform vec4 press;
uniform float squash;
float dentAt(vec2 at) {
  float q = distance(at, press.xy) / press.z;
  float dish = q < 1.0 ? -(1.0 - q * q) * (1.0 - q * q) : 0.0;
  float rim = (q - 1.05) / 0.22;
  return press.w * (dish + 0.22 * exp(-rim * rim));
}
vec3 stretch() { return vec3(1.0 + squash * 0.03, 1.0 + squash * 0.1, 1.0 - squash * 0.3); }
float topness(float z) { return clamp(z / ${THICKNESS.toFixed(2)}, 0.0, 1.0); }
`;
const MOVE = `
transformed = transformed * stretch() + vec3(0.0, 0.0, dentAt(position.xy) * topness(position.z));
`;
const TURN = `
vec2 slope = vec2(
  dentAt(position.xy + vec2(0.01, 0.0)) - dentAt(position.xy - vec2(0.01, 0.0)),
  dentAt(position.xy + vec2(0.0, 0.01)) - dentAt(position.xy - vec2(0.0, 0.01))
) / 0.02 * topness(position.z);
objectNormal = objectNormal / stretch();
objectNormal = normalize(vec3(objectNormal.xy - slope * objectNormal.z, objectNormal.z));
`;

function handled<T extends Material>(material: T, hold: Hold): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, hold);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${HANDLING}`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\n${TURN}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${MOVE}`);
  };
  return material;
}

let grain: Texture | null = null;

export function clayMesh(geometry: BufferGeometry, name: string, hold = letGo()): Mesh {
  grain ??= grainTexture();
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, normalMap: grain });
  const mesh = new Mesh(geometry, handled(material, hold));
  // shadows have to follow the same shape
  mesh.customDepthMaterial = handled(new MeshDepthMaterial(), hold);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
