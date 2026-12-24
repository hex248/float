import {
  type BufferGeometry,
  type Material,
  type Mesh,
  MeshBasicMaterial,
  type MeshBasicMaterialParameters,
  type PerspectiveCamera,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";

// meshes are also put on this layer, so that extra passes leave out any lines and points in the scene
export const MESH_LAYER = 1;

// a plain material with the same holes as the original, for drawing something else in its place
export function createStandIn(source: Material, parameters: MeshBasicMaterialParameters): MeshBasicMaterial {
  const { map = null, alphaMap = null } = source as { map?: Texture | null; alphaMap?: Texture | null };
  const hasHoles = source.alphaTest > 0;
  const material = new MeshBasicMaterial({
    map: hasHoles ? map : null,
    alphaMap: hasHoles ? alphaMap : null,
    alphaTest: source.alphaTest,
    side: source.side,
    toneMapped: false,
    ...parameters,
  });
  material.visible = source.visible;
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
