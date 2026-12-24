import {
  Color,
  type ColorRepresentation,
  type IUniform,
  type LoadingManager,
  type Material,
  Mesh,
  type Object3D,
  RepeatWrapping,
  ShaderMaterial,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import type { Automatic, Item, Shader, Tuning, Uniform } from "../../core/schema.ts";
import { asControl, isSame } from "../../core/tuning.ts";
import type { FileUrl } from "./load.ts";

// for shaders without a vertex file
const DEFAULT_VERTEX = `
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPosition;
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
void main() {
  vUv = uv;
  #include <beginnormal_vertex>
  #include <morphinstance_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  vNormal = normalize(mat3(modelMatrix) * objectNormal);
  vec4 world = modelMatrix * vec4(transformed, 1.0);
  vWorldPosition = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// makes line numbers in errors match the file
const numbered = (source: string) => `#line 1\n${source}`;

// a mistake in the shader files, rather than something about this browser
export class ShaderError extends Error {}

export type Sunlight = { sunDirection: Vector3; sunColor: Color; ambientColor: Color };
export type AutomaticValues = { [Name in Automatic]: IUniform };

export function createAutomaticValues(): AutomaticValues {
  return {
    time: { value: 0 },
    resolution: { value: new Vector2(1, 1) },
    sunDirection: { value: new Vector3(0, 1, 0) },
    sunColor: { value: new Color(0) },
    ambientColor: { value: new Color(1) },
  };
}

export const usesTime = (item: Item): boolean =>
  item.shaders.some(({ uniforms }) =>
    Object.values(uniforms).some((uniform) => "auto" in uniform && uniform.auto === "time"),
  );

function toValue(value: Exclude<Uniform, { texture: string } | { auto: string }>["value"]): unknown {
  if (typeof value === "string") return new Color(value as ColorRepresentation);
  if (!Array.isArray(value)) return value;
  const [x = 0, y = 0, z = 0, w = 0] = value;
  if (value.length === 2) return new Vector2(x, y);
  return value.length === 3 ? new Vector3(x, y, z) : new Vector4(x, y, z, w);
}

type Loaded = {
  shader: Shader;
  vertexShader: string;
  fragmentShader: string;
  uniforms: ShaderMaterial["uniforms"];
};

export class ShaderSet {
  private constructor(private readonly loaded: Loaded[]) {}

  static async load(
    item: Item,
    fileUrl: FileUrl,
    manager: LoadingManager,
    automatic: AutomaticValues,
  ): Promise<ShaderSet> {
    const readText = async (asset: string) => {
      const response = await fetch(fileUrl(asset));
      if (!response.ok) throw new Error("A shader file could not be loaded.");
      return response.text();
    };
    const loadTexture = async (asset: string, isColor: boolean): Promise<Texture> => {
      const texture = await new TextureLoader(manager).loadAsync(fileUrl(asset));
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.anisotropy = 8;
      // the same way up as the model's own textures
      texture.flipY = !/\.gl(b|tf)$/.test(item.asset);
      if (isColor) texture.colorSpace = SRGBColorSpace;
      return texture;
    };
    const toUniform = async (uniform: Uniform): Promise<IUniform> => {
      if ("auto" in uniform) return automatic[uniform.auto];
      if ("texture" in uniform) return { value: await loadTexture(uniform.texture, uniform.srgb) };
      return { value: toValue(uniform.value) };
    };
    const loaded = item.shaders.map(async (shader): Promise<Loaded> => {
      const uniforms = Object.entries(shader.uniforms).map(
        async ([name, uniform]) => [name, await toUniform(uniform)] as const,
      );
      return {
        shader,
        vertexShader: shader.vertex ? numbered(await readText(shader.vertex)) : DEFAULT_VERTEX,
        fragmentShader: numbered(await readText(shader.fragment)),
        uniforms: Object.fromEntries(await Promise.all(uniforms)),
      };
    });
    return new ShaderSet(await Promise.all(loaded));
  }

  apply(model: Object3D): void {
    const names = new Set<string>();
    const replace = (source: Material): Material => {
      names.add(source.name);
      const match =
        this.loaded.find(({ shader }) => shader.material === source.name) ??
        this.loaded.find(({ shader }) => shader.material === "*");
      if (!match) return source;
      const { vertexShader, fragmentShader, uniforms } = match;
      const { name, side, transparent, vertexColors, depthWrite } = source;
      return new ShaderMaterial({
        ...{ name, side, transparent, vertexColors, depthWrite },
        ...{ vertexShader, fragmentShader, uniforms },
      });
    };
    model.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const { material } = child;
      child.material = Array.isArray(material) ? material.map(replace) : replace(material);
      // shadows have to be cast by the moved surface too
      if (child.material instanceof ShaderMaterial) {
        child.frustumCulled = false;
        const { vertexShader, fragmentShader, uniforms, vertexColors } = child.material;
        child.customDepthMaterial = new ShaderMaterial({
          ...{ vertexShader, fragmentShader, uniforms, vertexColors },
        });
      }
    });
    const missing = this.loaded.find(({ shader }) => shader.material !== "*" && !names.has(shader.material));
    if (missing) {
      const known = [...names].filter(Boolean).join(", ") || "none with names";
      throw new ShaderError(`It has no material called "${missing.shader.material}". It has: ${known}.`);
    }
  }

  // values the user has not changed go back to where the agent set them
  tune(item: Item, tuning: Tuning[]): void {
    for (const { shader, uniforms } of this.loaded) {
      for (const [name, uniform] of Object.entries(shader.uniforms)) {
        const target = uniforms[name];
        if (!target || !("value" in uniform) || !asControl(uniform)) continue;
        const key = { item: item.id, material: shader.material, uniform: name };
        target.value = toValue(tuning.find((entry) => isSame(entry, key))?.value ?? uniform.value);
      }
    }
  }

  dispose(): void {
    for (const { shader, uniforms } of this.loaded) {
      for (const [name, uniform] of Object.entries(shader.uniforms)) {
        if ("texture" in uniform) uniforms[name]?.value.dispose();
      }
    }
  }
}

// the reason a program failed, with line numbers from the file
export function readShaderError(
  gl: WebGLRenderingContext,
  shaders: [kind: string, shader: WebGLShader][],
): string {
  for (const [kind, shader] of shaders) {
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) continue;
    const log = gl.getShaderInfoLog(shader) ?? "";
    const lines = [...log.matchAll(/ERROR: \d+:(\d+): (.*)/g)].map(
      ([, line, text]) => `line ${line}: ${text}`,
    );
    return `The ${kind} shader does not compile. ${lines.slice(0, 3).join(". ") || log}`;
  }
  return "The vertex and fragment shaders do not fit together. Check that their varyings match.";
}
