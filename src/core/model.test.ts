import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectResources, sniffModel } from "./model.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "float-test-"));
  await mkdir(join(dir, "model/textures"), { recursive: true });
  await writeFile(join(dir, "secret.png"), PNG);
  await writeFile(join(dir, "model/textures/old wood.png"), PNG);
});
afterEach(() => rm(dir, { recursive: true }));

const collectImage = (uri: string) =>
  collectResources(
    join(dir, "model/a.gltf"),
    Buffer.from(JSON.stringify({ asset: { version: "2.0" }, images: [{ uri }] })),
    "gltf",
  );

describe("model files", () => {
  test("collects the textures a gltf refers to", async () => {
    const { resources } = await collectImage("textures/old%20wood.png");
    expect(resources.map(({ uri, extension }) => [uri, extension])).toEqual([
      ["textures/old wood.png", "png"],
    ]);
  });

  test("never reads outside the model's folder", async () => {
    await symlink(join(dir, "secret.png"), join(dir, "model/link.png"));
    for (const uri of [
      "../secret.png",
      join(dir, "secret.png"),
      "link.png",
      "file:///etc/passwd",
      "https://x.y/a.png",
    ]) {
      expect(collectImage(uri)).rejects.toThrow("own folder");
    }
    expect(collectImage("missing.png")).rejects.toThrow("does not exist");
  });

  test("follows obj materials, and warns about missing ones", async () => {
    await writeFile(
      join(dir, "model/a.mtl"),
      "newmtl a\nmap_Kd -s 1 1 1 textures/old wood.png\nmap_Bump -bm 0.2 gone.png\n",
    );
    const { resources, warnings } = await collectResources(
      join(dir, "model/a.obj"),
      Buffer.from("mtllib a.mtl\nv 0 0 0\n"),
      "obj",
    );
    expect(resources.map(({ uri }) => uri)).toEqual(["a.mtl", "textures/old wood.png"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("gone.png");
  });

  test("recognises models by content, then by extension", () => {
    expect(sniffModel(Buffer.from("glTF\x02"), "a.bin")).toBe("glb");
    expect(sniffModel(Buffer.from("v 0 0 0"), "a.OBJ")).toBe("obj");
    expect(sniffModel(Buffer.from("hello"), "a.txt")).toBeNull();
  });
});
