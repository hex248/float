import {
  BufferGeometry,
  Color,
  type Material,
  type Mesh,
  NearestFilter,
  NoBlending,
  type PerspectiveCamera,
  type Scene,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { createStandIn, renderStandIns, type StandIn } from "./passes.ts";

export type Hit = { mesh: Mesh; triangle: number };
type Entry = StandIn & { offset: number; triangles: number; geometry: BufferGeometry };

const KEPT_ATTRIBUTES = ["position", "uv", "uv1", "skinIndex", "skinWeight"];

// every triangle needs its own three vertices, so that the vertex number tells which triangle it belongs to
function splitTriangles(source: BufferGeometry): BufferGeometry {
  const slim = new BufferGeometry();
  for (const name of KEPT_ATTRIBUTES) {
    if (source.hasAttribute(name)) slim.setAttribute(name, source.getAttribute(name));
  }
  if (source.morphAttributes.position) slim.morphAttributes.position = source.morphAttributes.position;
  slim.morphTargetsRelative = source.morphTargetsRelative;
  for (const group of source.groups) slim.addGroup(group.start, group.count, group.materialIndex);
  if (!source.index) return slim;
  slim.setIndex(source.index);
  return slim.toNonIndexed();
}

function createIdMaterial(source: Material, offset: number): Material {
  const material = createStandIn(source, { blending: NoBlending });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.idOffset = { value: offset };
    shader.vertexShader = shader.vertexShader
      .replace(
        "void main() {",
        "flat varying uint vTriangle;\nvoid main() {\n  vTriangle = uint(gl_VertexID) / 3u;",
      )
      .replace("flat varying", "flat out");
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "uniform float idOffset;\nflat in uint vTriangle;\nvoid main() {")
      .replace(
        "#include <dithering_fragment>",
        `uint id = uint(idOffset) + vTriangle + 1u;
        gl_FragColor = vec4(uvec4(id, id >> 8u, id >> 16u, id >> 24u) & 255u) / 255.0;`,
      );
  };
  // offsets differ per mesh but the program does not, and three keeps uniforms per material
  material.customProgramCacheKey = () => "float-triangle-id";
  return material;
}

// draws every triangle in its own colour and reads that back. unlike casting rays, this only ever finds what the
// user can see, and it stays exact for any shape of selection
export class TrianglePicker {
  private entries: Entry[] = [];
  private readonly target = new WebGLRenderTarget(1, 1, {
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  private pixels = new Uint8Array(4);
  private isFresh = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {}

  setMeshes(meshes: Mesh[]): void {
    let offset = 0;
    this.entries = meshes.map((mesh) => {
      const geometry = splitTriangles(mesh.geometry);
      const triangles = geometry.getAttribute("position").count / 3;
      const materials = [mesh.material].flat().map((material) => createIdMaterial(material, offset));
      const entry = { mesh, offset, triangles, geometry, materials };
      offset += triangles;
      return entry;
    });
    this.invalidate();
  }

  // call after anything moves
  invalidate(): void {
    this.isFresh = false;
  }

  private draw(camera: PerspectiveCamera, width: number, height: number): void {
    if (this.isFresh && this.target.width === width && this.target.height === height) return;
    const { renderer } = this;
    this.target.setSize(width, height);
    const clearColor = renderer.getClearColor(new Color());
    const clearAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderStandIns(renderer, this.scene, camera, this.entries);
    this.pixels = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(this.target, 0, 0, width, height, this.pixels);
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColor, clearAlpha);
    this.isFresh = true;
  }

  // x and y are pixels from the top left
  pick(camera: PerspectiveCamera, width: number, height: number, x: number, y: number): Hit | null {
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    this.draw(camera, width, height);
    const start = ((height - 1 - Math.floor(y)) * width + Math.floor(x)) * 4;
    const [a = 0, b = 0, c = 0, d = 0] = this.pixels.subarray(start, start + 4);
    const id = a + b * 256 + c * 65536 + d * 16777216 - 1;
    const entry = this.entries.find(({ offset, triangles }) => id >= offset && id < offset + triangles);
    return entry ? { mesh: entry.mesh, triangle: id - entry.offset } : null;
  }

  dispose(): void {
    this.target.dispose();
    for (const { geometry, materials } of this.entries) {
      geometry.dispose();
      for (const material of materials) material.dispose();
    }
  }
}
