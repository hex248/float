import {
  type BufferGeometry,
  Group,
  InstancedMesh,
  LoadingManager,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  type Object3D,
} from "three";
import dracoWasm from "three/examples/jsm/libs/draco/gltf/draco_decoder.wasm" with { type: "file" };
import dracoWrapper from "three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js" with { type: "file" };
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import type { Item } from "../../core/schema.ts";

export type FileUrl = (asset: string) => string;

const draco = new DRACOLoader().setDecoderPath({
  js: new URL(dracoWrapper, location.href).href,
  wasm: new URL(dracoWasm, location.href).href,
});

// models ask for textures by their own names, which have to be turned into the names float stored them under.
// anything else is refused, so a model cannot make the browser contact another server
export function createManager(item: Item, fileUrl: FileUrl): LoadingManager {
  const base = fileUrl("");
  const manager = new LoadingManager();
  const textures = item.shaders.flatMap(({ uniforms }) =>
    Object.values(uniforms).flatMap((uniform) => ("texture" in uniform ? uniform.texture : [])),
  );
  const known = new Set([item.asset, ...Object.values(item.resources), ...textures].map(fileUrl));
  manager.setURLModifier((url) => {
    if (known.has(url) || url.startsWith("blob:") || url.startsWith("data:")) return url;
    const name = url.startsWith(base) ? url.slice(base.length) : url;
    const asset = item.resources[name] ?? item.resources[decodeURI(name)];
    return asset ? fileUrl(asset) : "data:,";
  });
  return manager;
}

function plainMesh(geometry: BufferGeometry): Mesh {
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const vertexColors = geometry.hasAttribute("color");
  return new Mesh(
    geometry,
    new MeshStandardMaterial({ color: vertexColors ? "white" : "#b8b8b8", roughness: 0.6, vertexColors }),
  );
}

// older formats use materials that ignore environment light, so they would look wrong beside the others
function toStandard(material: Material): Material {
  if (!(material instanceof MeshPhongMaterial || material instanceof MeshLambertMaterial)) return material;
  const { name, color, map, normalMap, bumpMap, bumpScale, emissive, emissiveMap, alphaMap } = material;
  const { opacity, transparent, alphaTest, side, vertexColors, normalScale, emissiveIntensity } = material;
  const shininess = material instanceof MeshPhongMaterial ? material.shininess : 10;
  const roughness = Math.sqrt(2 / (Math.max(shininess, 0) + 2));
  return new MeshStandardMaterial({
    ...{ name, color, map, normalMap, normalScale, bumpMap, bumpScale, emissive, emissiveMap, alphaMap },
    ...{ opacity, transparent, alphaTest, side, vertexColors, roughness, emissiveIntensity },
  });
}

// blender materials have white emission at strength 0, but its fbx files leave the strength out and the loader
// then assumes 1. plain white emission is far more likely to be that than a real light
function removeFalseGlow(object: Object3D): Object3D {
  object.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    for (const material of [child.material].flat()) {
      if (!(material instanceof MeshPhongMaterial || material instanceof MeshLambertMaterial)) continue;
      const isWhite = material.emissive.getHex() === 0xffffff;
      if (isWhite && material.emissiveIntensity === 1 && !material.emissiveMap)
        material.emissiveIntensity = 0;
    }
  });
  return object;
}

async function loadObject(item: Item, fileUrl: FileUrl, manager: LoadingManager): Promise<Object3D> {
  const url = fileUrl(item.asset);
  const extension = item.asset.slice(item.asset.lastIndexOf(".") + 1);
  switch (extension) {
    case "stl":
      return plainMesh(await new STLLoader(manager).loadAsync(url));
    case "ply":
      return plainMesh(await new PLYLoader(manager).loadAsync(url));
    case "fbx":
      return removeFalseGlow(await new FBXLoader(manager).loadAsync(url));
    case "obj": {
      const loader = new OBJLoader(manager);
      const library = Object.keys(item.resources).find((name) => item.resources[name]?.endsWith(".mtl"));
      if (library) {
        const materials = await new MTLLoader(manager).loadAsync(fileUrl("") + library);
        materials.preload();
        loader.setMaterials(materials);
      }
      return loader.loadAsync(url);
    }
    default: {
      const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
      const { scene, animations } = await loader.loadAsync(url);
      scene.animations = animations;
      return scene;
    }
  }
}

// comments need every copy to be a mesh of its own
function separateInstances(object: Object3D): void {
  const instanced: InstancedMesh[] = [];
  object.traverse((child) => {
    if (child instanceof InstancedMesh) instanced.push(child);
  });
  for (const source of instanced) {
    const copies = new Group();
    copies.name = source.name;
    copies.userData = source.userData;
    copies.applyMatrix4(source.matrix);
    for (let index = 0; index < source.count; index++) {
      const copy = new Mesh(source.geometry, source.material);
      const matrix = new Matrix4();
      source.getMatrixAt(index, matrix);
      copy.applyMatrix4(matrix);
      copies.add(copy);
    }
    copies.add(...source.children);
    source.parent?.add(copies);
    source.removeFromParent();
  }
}

// the returned group turns the model upright for viewing. inside it, coordinates are those of the file
export async function loadModel(item: Item, fileUrl: FileUrl, manager: LoadingManager): Promise<Group> {
  const object = await loadObject(item, fileUrl, manager);
  separateInstances(object);
  const isGltf = /\.gl(b|tf)$/.test(item.asset);
  object.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    child.castShadow = true;
    child.receiveShadow = true;
    if (isGltf) return;
    child.material = Array.isArray(child.material)
      ? child.material.map(toStandard)
      : toStandard(child.material);
  });
  const upright = new Group();
  upright.add(object);
  upright.animations = object.animations;
  if (item.asset.endsWith(".stl")) upright.rotation.x = -Math.PI / 2;
  upright.updateMatrixWorld(true);
  return upright;
}

// gltf node names lose spaces and dots when loaded, and the originals are what the agent knows them by
export function meshName(mesh: Object3D, node: number): string {
  const { name } = mesh.userData;
  if (typeof name === "string" && name) return name;
  const parent = mesh.parent?.userData.name;
  if (typeof parent === "string" && parent) return parent;
  return mesh.name || `mesh ${node}`;
}
