import {
  type BufferGeometry,
  type Material,
  type MaterialParameters,
  type Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  type Scene,
  ShaderMaterial,
  type Texture,
  type WebGLRenderer,
} from "three";

// meshes are also put on this layer, so that extra passes leave out any lines and points in the scene
export const MESH_LAYER = 1;

export type Patch = {
  // identifies the patched program, as three.js would otherwise reuse the plain one
  name: string;
  parameters: MaterialParameters;
  uniforms: Record<string, { value: unknown }>;
  // `head` declares things, and `body` runs after the original main function
  vertex: { head: string; body: string };
  fragment: { head: string; body: string };
};

const MAIN = /\bvoid\s+main\s*\(\s*(void)?\s*\)/;

function extendMain(source: string, { head, body }: Patch["vertex"]): string {
  const original = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "").replace(MAIN, "void floatOriginal()");
  return `${original}\n${head}\nvoid main() {\n  floatOriginal();\n${body}\n}`;
}

// draws something else in the place of a material, with the same holes and, for shaders, the same displacement
export function createStandIn(source: Material, patch: Patch): Material {
  if (source instanceof ShaderMaterial) {
    const { vertexColors, side, visible } = source;
    // see-through parts do not count as surface
    const holes = source.transparent ? "  if (gl_FragColor.a < 0.02) discard;\n" : "";
    return new ShaderMaterial({
      ...{ vertexColors, side, visible, toneMapped: false },
      ...patch.parameters,
      vertexShader: extendMain(source.vertexShader, patch.vertex),
      fragmentShader: extendMain(source.fragmentShader, {
        ...patch.fragment,
        body: holes + patch.fragment.body,
      }),
      // shared rather than copied, so they follow the sliders
      uniforms: { ...source.uniforms, ...patch.uniforms },
    });
  }

  const { map = null, alphaMap = null } = source as { map?: Texture | null; alphaMap?: Texture | null };
  const hasHoles = source.alphaTest > 0;
  const material = new MeshBasicMaterial({
    map: hasHoles ? map : null,
    alphaMap: hasHoles ? alphaMap : null,
    alphaTest: source.alphaTest,
    side: source.side,
    visible: source.visible,
    toneMapped: false,
    ...patch.parameters,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, patch.uniforms);
    shader.vertexShader = extendMain(shader.vertexShader, patch.vertex);
    shader.fragmentShader = extendMain(shader.fragmentShader, patch.fragment);
  };
  material.customProgramCacheKey = () => patch.name;
  return material;
}

export type StandIn = { mesh: Mesh; geometry?: BufferGeometry; materials: Material[] };

export function renderStandIns(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  standIns: StandIn[],
): void {
  const originals = standIns.map(({ mesh }) => ({ geometry: mesh.geometry, material: mesh.material }));
  for (const { mesh, geometry, materials } of standIns) {
    const [first] = materials;
    if (geometry) mesh.geometry = geometry;
    if (first) mesh.material = Array.isArray(mesh.material) ? materials : first;
  }
  const { background } = scene;
  const layers = camera.layers.mask;
  const shadows = renderer.shadowMap.enabled;
  scene.background = null;
  camera.layers.set(MESH_LAYER);
  renderer.shadowMap.enabled = false;

  renderer.render(scene, camera);

  renderer.shadowMap.enabled = shadows;
  camera.layers.mask = layers;
  scene.background = background;
  standIns.forEach(({ mesh }, index) => {
    Object.assign(mesh, originals[index]);
  });
}
