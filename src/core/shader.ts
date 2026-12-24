import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { UserError } from "./errors.ts";
import { sniffImage } from "./image.ts";
import type { Resource } from "./model.ts";
import type { Manifest, Shader } from "./schema.ts";

type ManifestShaders = NonNullable<Manifest["groups"][number]["items"][number]["shaders"]>;

const MAIN = /\bvoid\s+main\s*\(/;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
}

async function readBytes(path: string): Promise<Buffer> {
  return readFile(path).catch(() => {
    throw new UserError(`Cannot read ${path}`);
  });
}

async function readSource(path: string): Promise<string> {
  const text = (await readBytes(path)).toString("utf8");
  const code = stripComments(text);
  if (!MAIN.test(code)) throw new UserError(`${path} has no main function`);
  if (/^\s*#version/m.test(code)) {
    throw new UserError(`${path} has a #version line. Remove it, because three.js adds its own.`);
  }
  const include = /^\s*#include\s+["<]([^">]*[./][^">]*)[">]/m.exec(code);
  if (include) {
    throw new UserError(`${path} includes ${include[1]}. Only three.js shader chunks can be included.`);
  }
  return text;
}

// reads every file the shaders need. mistakes are caught here where possible, since the agent sees these errors
// and would not see the ones in the browser
export async function collectShaders(
  shaders: ManifestShaders,
  materials: string[] | null,
  baseDir: string,
  store: (resource: Pick<Resource, "extension" | "bytes">) => string,
): Promise<Shader[]> {
  const collected: Shader[] = [];
  for (const [material, shader] of Object.entries(shaders)) {
    if (materials && material !== "*" && !materials.includes(material)) {
      const known = materials.map((name) => JSON.stringify(name)).join(", ") || "none with names";
      throw new UserError(`There is no material called "${material}". The model has: ${known}`);
    }
    const paths = [shader.fragment, shader.vertex ?? []].flat().map((path) => resolve(baseDir, path));
    const sources = await Promise.all(paths.map(readSource));
    const code = sources.map(stripComments).join("\n");
    const [fragment = "", vertex] = sources.map((text) =>
      store({ extension: "glsl", bytes: Buffer.from(text) }),
    );

    const uniforms: Shader["uniforms"] = {};
    for (const [name, uniform] of Object.entries(shader.uniforms)) {
      if (!new RegExp(`\\buniform\\s[^;]*\\b${name}\\b`).test(code)) {
        throw new UserError(`${paths.join(" and ")} never declare the uniform ${name}`);
      }
      if (!("texture" in uniform)) {
        uniforms[name] = uniform;
        continue;
      }
      const path = resolve(baseDir, uniform.texture);
      const bytes = await readBytes(path);
      const extension = sniffImage(bytes);
      if (!extension) throw new UserError(`${path} is not a PNG, JPG or WebP`);
      uniforms[name] = { ...uniform, texture: store({ extension, bytes }) };
    }
    collected.push({ material, fragment, vertex: vertex ?? null, uniforms });
  }
  return collected;
}
