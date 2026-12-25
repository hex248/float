import {
  BackSide,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  NoToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  type Texture,
  Vector3,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Lighting } from "../../core/schema.ts";
import type { Sunlight } from "./shaders.ts";

type Rgb = [number, number, number];
// about how bright the studio room is on average
const ROOM: Rgb = [1, 1, 1];
type Setup = {
  // without one, it is the same as the page around it
  background?: string;
  // strength of the light that comes from all around
  ambient: number;
  // light from above, from the horizon and from below, in linear values. studio uses a room instead
  sky?: { top: Rgb; horizon: Rgb; ground: Rgb };
  sun?: { color: string; intensity: number; direction: Rgb };
};

// tuned so that a white model keeps its shape instead of clipping
const SETUPS: Record<Lighting, Setup> = {
  studio: {
    ambient: 0.4,
    sun: { color: "#ffffff", intensity: 1.3, direction: [-0.6, 1, 0.8] },
  },
  daylight: {
    background: "#7d8790",
    ambient: 0.6,
    sky: { top: [0.45, 0.65, 1], horizon: [0.9, 0.95, 1], ground: [0.22, 0.2, 0.17] },
    sun: { color: "#fff4e0", intensity: 2.3, direction: [0.5, 1, 0.65] },
  },
  sunset: {
    background: "#3b2f35",
    ambient: 0.5,
    sky: { top: [0.12, 0.14, 0.32], horizon: [0.95, 0.42, 0.2], ground: [0.09, 0.06, 0.07] },
    sun: { color: "#ff9a4d", intensity: 2.6, direction: [-1, 0.32, 0.55] },
  },
  night: {
    background: "#0f1116",
    ambient: 1,
    sky: { top: [0.03, 0.045, 0.1], horizon: [0.06, 0.08, 0.14], ground: [0.012, 0.012, 0.016] },
    sun: { color: "#a9c1ff", intensity: 0.7, direction: [-0.4, 1, -0.5] },
  },
  // the same light from everywhere, which shows textures as they are
  flat: {
    ambient: 1,
    sky: { top: [1, 1, 1], horizon: [1, 1, 1], ground: [1, 1, 1] },
  },
};

export const LIGHTING_LABELS: Record<Lighting, string> = {
  studio: "Studio",
  daylight: "Daylight",
  sunset: "Sunset",
  night: "Night",
  flat: "Flat",
};

function createSky({ top, horizon, ground }: NonNullable<Setup["sky"]>): Scene {
  const geometry = new SphereGeometry(10, 32, 32);
  const positions = geometry.getAttribute("position");
  const colors: number[] = [];
  for (let index = 0; index < positions.count; index++) {
    const height = positions.getY(index) / 10;
    const end = height > 0 ? top : ground;
    const amount = Math.abs(height) ** (height > 0 ? 0.6 : 0.3);
    colors.push(...horizon.map((value, channel) => value + ((end[channel] ?? 0) - value) * amount));
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const scene = new Scene();
  scene.add(new Mesh(geometry, new MeshBasicMaterial({ side: BackSide, vertexColors: true })));
  return scene;
}

export class LightingRig {
  private readonly environments = new Map<Lighting, Texture>();
  private readonly sun = new DirectionalLight();
  backdrop = "#262626";

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {
    renderer.shadowMap.type = PCFShadowMap;
    this.sun.shadow.mapSize.set(2048, 2048);
    scene.add(this.sun, this.sun.target);
  }

  private environment(lighting: Lighting): Texture {
    const cached = this.environments.get(lighting);
    if (cached) return cached;
    const generator = new PMREMGenerator(this.renderer);
    const { sky } = SETUPS[lighting];
    const texture = generator.fromScene(sky ? createSky(sky) : new RoomEnvironment(), sky ? 0 : 0.04).texture;
    generator.dispose();
    this.environments.set(lighting, texture);
    return texture;
  }

  apply(lighting: Lighting, center: Vector3, radius: number): void {
    const { background, ambient, sun } = SETUPS[lighting];
    this.scene.environment = this.environment(lighting);
    this.scene.environmentIntensity = ambient;
    this.scene.background = new Color(background ?? this.backdrop);
    this.renderer.toneMapping = lighting === "flat" ? NoToneMapping : NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;

    this.sun.visible = sun !== undefined;
    if (!sun) return;
    this.sun.color.set(sun.color);
    this.sun.intensity = sun.intensity;
    this.sun.castShadow = true;
    this.sun.target.position.copy(center);
    this.sun.position
      .set(...sun.direction)
      .setLength(radius * 3)
      .add(center);
    this.sun.shadow.normalBias = radius * 0.004;
    const { camera } = this.sun.shadow;
    camera.left = camera.bottom = -radius * 1.05;
    camera.right = camera.top = radius * 1.05;
    camera.near = radius;
    camera.far = radius * 5;
    camera.updateProjectionMatrix();
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();
  }

  // roughly the same light, for shaders that do their own shading
  describe(lighting: Lighting): Sunlight {
    const { ambient, sky, sun } = SETUPS[lighting];
    const { top, horizon, ground } = sky ?? { top: ROOM, horizon: ROOM, ground: ROOM };
    const average = (channel: 0 | 1 | 2) =>
      ((top[channel] + horizon[channel] * 2 + ground[channel]) / 4) * ambient;
    return {
      sunDirection: new Vector3(...(sun?.direction ?? [0, 1, 0])).normalize(),
      sunColor: new Color(sun?.color ?? 0).multiplyScalar(sun?.intensity ?? 0),
      ambientColor: new Color(average(0), average(1), average(2)),
    };
  }

  dispose(): void {
    for (const texture of this.environments.values()) texture.dispose();
    this.sun.dispose();
  }
}
