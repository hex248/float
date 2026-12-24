import {
  BufferGeometry,
  Color,
  type Material,
  type Mesh,
  NearestFilter,
  NoBlending,
  type PerspectiveCamera,
  type Scene,
  ShaderMaterial,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { createStandIn, renderStandIns, type StandIn } from "./passes.ts";

export type Hit = {
  mesh: Mesh;
  triangle: number;
  // how close it is to each corner of the triangle
  weights: Vector3;
  // whether the triangle's corners run anticlockwise on screen
  isFront: boolean;
  // where it appears in the world, after any displacement
  shown: Vector3;
};
type Entry = StandIn & { offset: number; triangles: number; geometry: BufferGeometry };

const KEPT_ATTRIBUTES = ["position", "uv", "uv1", "skinIndex", "skinWeight"];
// which triangle, where on it, and how far away
const LAYERS = 3;

// every triangle needs its own three vertices, so that the vertex number tells which triangle it belongs to
function splitTriangles({ geometry, material }: Mesh): BufferGeometry {
  const slim = new BufferGeometry();
  // shaders can use any attribute
  const hasShader = [material].flat().some((entry) => entry instanceof ShaderMaterial);
  for (const name of hasShader ? Object.keys(geometry.attributes) : KEPT_ATTRIBUTES) {
    if (geometry.hasAttribute(name)) slim.setAttribute(name, geometry.getAttribute(name));
  }
  if (hasShader) slim.morphAttributes = { ...geometry.morphAttributes };
  else if (geometry.morphAttributes.position) {
    slim.morphAttributes.position = geometry.morphAttributes.position;
  }
  slim.morphTargetsRelative = geometry.morphTargetsRelative;
  for (const group of geometry.groups) slim.addGroup(group.start, group.count, group.materialIndex);
  if (!geometry.index) return slim;
  slim.setIndex(geometry.index);
  return slim.toNonIndexed();
}

function createIdMaterial(source: Material, offset: number): Material {
  return createStandIn(source, {
    // offsets differ per mesh but the program does not, and three keeps uniforms per material
    name: "float-triangle-id",
    parameters: { blending: NoBlending },
    uniforms: { floatOffset: { value: offset } },
    vertex: {
      head: "flat out highp uint vFloatTriangle;\nout highp vec3 vFloatWeights;",
      body: `  vFloatTriangle = uint(gl_VertexID) / 3u;
        int corner = gl_VertexID % 3;
        vFloatWeights = vec3(corner == 0, corner == 1, corner == 2);`,
    },
    fragment: {
      head: `uniform highp float floatOffset;
        flat in highp uint vFloatTriangle;
        in highp vec3 vFloatWeights;
        layout(location = 1) out highp vec4 floatWeights;
        layout(location = 2) out highp vec4 floatDepth;
        highp vec4 packBytes(highp uint value) {
          return vec4(uvec4(value, value >> 8u, value >> 16u, value >> 24u) & 255u) / 255.0;
        }`,
      body: `  gl_FragColor = packBytes(uint(floatOffset) + vFloatTriangle + 1u);
        uvec2 weights = uvec2(clamp(vFloatWeights.yz, 0.0, 1.0) * 65535.0 + 0.5);
        floatWeights = packBytes(weights.x | (weights.y << 16u));
        highp vec2 dx = dFdx(vFloatWeights.yz);
        highp vec2 dy = dFdy(vFloatWeights.yz);
        uint front = dx.x * dy.y - dx.y * dy.x > 0.0 ? 1u : 0u;
        floatDepth = packBytes(uint(gl_FragCoord.z * 16777215.0) | (front << 24u));`,
    },
  });
}

// draws every triangle in its own colour and reads that back. unlike casting rays, this only ever finds what the
// user can see, and it stays exact for any shape of selection and for surfaces that a shader has moved
export class TrianglePicker {
  private entries: Entry[] = [];
  private readonly target = new WebGLRenderTarget(1, 1, {
    count: LAYERS,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  private layers: DataView[] = [];
  private isFresh = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {}

  setMeshes(meshes: Mesh[]): void {
    let offset = 0;
    this.entries = meshes.map((mesh) => {
      const geometry = splitTriangles(mesh);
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
    this.layers = Array.from({ length: LAYERS }, (_, layer) => {
      const pixels = new Uint8Array(width * height * 4);
      renderer.readRenderTargetPixels(this.target, 0, 0, width, height, pixels, undefined, layer);
      return new DataView(pixels.buffer);
    });
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColor, clearAlpha);
    this.isFresh = true;
  }

  // x and y are pixels from the top left
  pick(camera: PerspectiveCamera, width: number, height: number, x: number, y: number): Hit | null {
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    this.draw(camera, width, height);
    const [column, row] = [Math.floor(x), height - 1 - Math.floor(y)];
    const [id = 0, weights = 0, depth = 0] = this.layers.map((layer) =>
      layer.getUint32((row * width + column) * 4, true),
    );
    const triangle = id - 1;
    const entry = this.entries.find(
      ({ offset, triangles }) => triangle >= offset && triangle < offset + triangles,
    );
    if (!entry) return null;
    const second = (weights & 0xffff) / 0xffff;
    const third = (weights >>> 16) / 0xffff;
    return {
      mesh: entry.mesh,
      triangle: triangle - entry.offset,
      weights: new Vector3(1 - second - third, second, third),
      isFront: depth >>> 24 === 1,
      shown: new Vector3(
        ((column + 0.5) / width) * 2 - 1,
        ((row + 0.5) / height) * 2 - 1,
        ((depth & 0xffffff) / 0xffffff) * 2 - 1,
      ).unproject(camera),
    };
  }

  // the pixel that shows a spot on a triangle, or the nearest one to it on that triangle. null if none is visible
  find(
    camera: PerspectiveCamera,
    width: number,
    height: number,
    spot: Pick<Hit, "mesh" | "triangle" | "weights">,
  ): { x: number; y: number } | null {
    this.draw(camera, width, height);
    const [ids, weights] = this.layers;
    const entry = this.entries.find(({ mesh }) => mesh === spot.mesh);
    if (!entry || !ids || !weights) return null;
    const id = entry.offset + spot.triangle + 1;
    let nearest: { x: number; y: number } | null = null;
    let shortest = Number.POSITIVE_INFINITY;
    for (let pixel = 0; pixel < width * height; pixel++) {
      if (ids.getUint32(pixel * 4, true) !== id) continue;
      const packed = weights.getUint32(pixel * 4, true);
      const distance = Math.hypot(
        (packed & 0xffff) / 0xffff - spot.weights.y,
        (packed >>> 16) / 0xffff - spot.weights.z,
      );
      if (distance >= shortest) continue;
      shortest = distance;
      nearest = { x: (pixel % width) + 0.5, y: height - Math.floor(pixel / width) - 0.5 };
    }
    return nearest;
  }

  dispose(): void {
    this.target.dispose();
    for (const { geometry, materials } of this.entries) {
      geometry.dispose();
      for (const material of materials) material.dispose();
    }
  }
}
