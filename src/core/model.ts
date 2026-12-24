import { readFile, realpath } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { UserError } from "./errors.ts";
import { sniffImage } from "./image.ts";

export type ModelExtension = "glb" | "gltf" | "obj" | "fbx" | "stl" | "ply";

// a file the model needs, under the name the model uses for it
export type Resource = { uri: string; extension: string; bytes: Buffer };
// materials is null when their names are only known once the browser has loaded the model
type Collected = { resources: Resource[]; materials: string[] | null; warnings: string[] };

const GLB_JSON_CHUNK = 0x4e4f534a;
const UNSUPPORTED_EXTENSIONS: Record<string, string> = {
  KHR_texture_basisu: "KTX2 textures. Export them as PNG, JPG or WebP",
};
const MTL_TEXTURE = /^\s*(map_\w+|bump|disp|norm)\s+(.+)$/i;
const MTL_OPTIONS = /-(?:bm\s+\S+|[so]\s+\S+\s+\S+\s+\S+)\s*/g;

export function sniffModel(bytes: Buffer, path: string): ModelExtension | null {
  const head = bytes.subarray(0, 64).toString("latin1");
  if (head.startsWith("glTF")) return "glb";
  if (head.startsWith("Kaydara FBX Binary") || head.startsWith("; FBX")) return "fbx";
  if (/^ply\r?\n/.test(head)) return "ply";
  const extension = extname(path).toLowerCase();
  if (extension === ".gltf") return "gltf";
  if (extension === ".stl") return "stl";
  if (extension === ".obj") return "obj";
  return null;
}

type Gltf = {
  buffers?: { uri?: string }[];
  images?: { uri?: string }[];
  materials?: { name?: string }[];
  extensionsRequired?: string[];
};

function parseGltf(bytes: Buffer, extension: "glb" | "gltf", path: string): Gltf {
  try {
    if (extension === "gltf") return JSON.parse(bytes.toString("utf8"));
    if (bytes.readUInt32LE(16) !== GLB_JSON_CHUNK) throw new Error("no JSON chunk");
    return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8"));
  } catch {
    throw new UserError(`${path} is not a valid ${extension.toUpperCase()} file`);
  }
}

function decodeUri(uri: string): string {
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

// a downloaded model could name any file on this machine, so only files beside it are ever read
async function readBeside(modelPath: string, uri: string): Promise<Buffer> {
  if (/^[a-z][a-z\d+.-]+:/i.test(uri)) {
    throw new UserError(`${modelPath} refers to ${uri}. Models can only use files in their own folder.`);
  }
  const folder = await realpath(dirname(modelPath));
  const path = await realpath(resolve(folder, uri.replaceAll("\\", "/"))).catch(() => {
    throw new UserError(`${modelPath} needs ${uri}, which does not exist`);
  });
  if (!path.startsWith(folder + sep)) {
    throw new UserError(`${modelPath} refers to ${uri}. Models can only use files in their own folder.`);
  }
  return readFile(path);
}

async function collectGltf(path: string, bytes: Buffer, extension: "glb" | "gltf"): Promise<Collected> {
  const gltf = parseGltf(bytes, extension, path);
  for (const name of gltf.extensionsRequired ?? []) {
    const reason = UNSUPPORTED_EXTENSIONS[name];
    if (reason) throw new UserError(`${path} uses ${reason}`);
  }
  const resources = new Map<string, Resource>();
  const add = async (rawUri: string | undefined, isImage: boolean) => {
    if (!rawUri || rawUri.startsWith("data:")) return;
    const uri = decodeUri(rawUri);
    if (resources.has(uri)) return;
    const content = await readBeside(path, uri);
    const type = isImage ? sniffImage(content) : "bin";
    if (!type) throw new UserError(`${path} uses ${uri}, which is not a PNG, JPG or WebP`);
    resources.set(uri, { uri, extension: type, bytes: content });
  };
  for (const { uri } of gltf.buffers ?? []) await add(uri, false);
  for (const { uri } of gltf.images ?? []) await add(uri, true);
  const materials = (gltf.materials ?? []).flatMap(({ name }) => name || []);
  return { resources: [...resources.values()], materials, warnings: [] };
}

// obj files are often passed around without their materials, so gaps are reported rather than refused
async function collectObj(path: string, bytes: Buffer): Promise<Collected> {
  const resources = new Map<string, Resource>();
  const warnings: string[] = [];
  const add = async (uri: string, read: (content: Buffer) => string | null): Promise<Buffer | null> => {
    if (resources.has(uri)) return null;
    try {
      const content = await readBeside(path, uri);
      const extension = read(content);
      if (!extension) throw new UserError(`${uri} is not a PNG, JPG or WebP`);
      resources.set(uri, { uri, extension, bytes: content });
      return content;
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      warnings.push(error.message);
      return null;
    }
  };
  for (const [, name = ""] of bytes.toString("utf8").matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)) {
    const material = await add(name, () => "mtl");
    for (const line of material?.toString("utf8").split(/\r?\n/) ?? []) {
      const texture = MTL_TEXTURE.exec(line)?.[2]?.replace(MTL_OPTIONS, "").trim();
      if (texture) await add(texture, sniffImage);
    }
  }
  return { resources: [...resources.values()], materials: null, warnings };
}

export async function collectResources(
  path: string,
  bytes: Buffer,
  extension: ModelExtension,
): Promise<Collected> {
  if (extension === "glb" || extension === "gltf") return collectGltf(path, bytes, extension);
  if (extension === "obj") return collectObj(path, bytes);
  const warnings =
    extension === "fbx"
      ? ["FBX materials may not look the same as in the original app, and only embedded textures are shown."]
      : [];
  return { resources: [], materials: null, warnings };
}
