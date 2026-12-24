// reviews a box whose size is known, so that marks on it can be checked exactly
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { BoxGeometry } from "three";

type Context = {
  dir: string;
  shots: string | undefined;
  page: Page;
  run: (...args: string[]) => Promise<{ stdout: string; stderr: string; code: number }>;
  shot: (name: string) => Promise<void>;
};

// 2 units wide, standing on the ground, with its buffer and texture in separate files
async function writeBox(dir: string, name: string): Promise<void> {
  const geometry = new BoxGeometry(2, 2, 2);
  const { position, normal, uv } = geometry.attributes;
  const { index } = geometry;
  assert(position && normal && uv && index);
  const parts = [position.array, normal.array, uv.array, index.array].map((array) =>
    Buffer.from(array.buffer, array.byteOffset, array.byteLength),
  );
  let byteOffset = 0;
  const bufferViews = parts.map(({ byteLength }) => {
    const view = { buffer: 0, byteOffset, byteLength };
    byteOffset += byteLength;
    return view;
  });
  await writeFile(join(dir, `${name}.bin`), Buffer.concat(parts));
  const accessor = (bufferView: number, type: string, count: number) => ({
    ...{ bufferView, type, count, componentType: bufferView === 3 ? 5123 : 5126 },
    ...(bufferView === 0 ? { min: [-1, -1, -1], max: [1, 1, 1] } : {}),
  });
  const gltf = {
    asset: { version: "2.0" },
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Main Body", mesh: 0, translation: [0, 1, 0] }],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] },
    ],
    materials: [
      { name: "Red Paint", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } },
    ],
    textures: [{ source: 0 }],
    images: [{ uri: "ember.png" }],
    buffers: [{ uri: `${name}.bin`, byteLength: byteOffset }],
    bufferViews,
    accessors: [
      accessor(0, "VEC3", position.count),
      accessor(1, "VEC3", normal.count),
      accessor(2, "VEC2", uv.count),
      accessor(3, "SCALAR", index.count),
    ],
  };
  await writeFile(join(dir, `${name}.gltf`), JSON.stringify(gltf));
}

export async function reviewModels({ dir, shots, page, run, shot }: Context): Promise<void> {
  await writeBox(dir, "box");
  const items = [{ id: "box", title: "Box", file: "box.gltf", lighting: ["daylight", "night"] }];
  const writeManifest = (title: string) =>
    writeFile(
      join(dir, "models.json"),
      JSON.stringify({ title, groups: [{ id: "all", title: "All", items }] }),
    );
  await writeManifest("Crate, first draft");
  const submitted = await run("submit", "--manifest", "models.json");
  assert.equal(submitted.code, 0, submitted.stderr);
  const id = /review: (\S+)/.exec(submitted.stdout)?.[1] ?? "";
  await page.goto(/url: (\S+)/.exec(submitted.stdout)?.[1] ?? "");

  const stage = page.getByTestId("stage");
  const ready = page.locator('[data-testid=stage][data-status="ready"]');
  await ready.waitFor();
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  const addComment = async (text: string) => {
    await comment.fill(text);
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByRole("button", { name: text }).or(page.getByText(text)).first().waitFor();
  };
  const box = await stage.boundingBox();
  assert(box);
  const center = [box.x + box.width / 2, box.y + box.height / 2] as const;

  // empty space is not part of the model
  await page.mouse.click(box.x + 5, box.y + 5);
  assert.equal(await page.getByText(/point on Main Body/).count(), 0);

  // double-clicking makes that spot the centre to orbit around
  await page.keyboard.press("v");
  await page.mouse.dblclick(...center);
  await page.keyboard.press("p");
  await page.waitForTimeout(400);
  await page.mouse.click(...center);
  await page.getByText(/point on Main Body/).waitFor();
  await addComment("Scratch this");

  await page.getByRole("button", { name: /Paint an area/ }).click();
  await page.mouse.move(center[0] - 60, center[1] + 20);
  await page.mouse.down();
  await page.mouse.move(center[0], center[1] + 40, { steps: 8 });
  await page.mouse.up();
  await page.getByText(/area on Main Body/).waitFor();
  // turning the model with the other button, then painting more, adds to the same mark
  await page.mouse.move(...center);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(center[0] - 120, center[1], { steps: 6 });
  await page.mouse.up({ button: "right" });
  await page.mouse.move(center[0] + 90, center[1]);
  await page.mouse.down();
  await page.mouse.move(center[0] + 90, center[1] + 60, { steps: 8 });
  await page.mouse.up();
  await shot("model-brush");
  await addComment("Too shiny");

  await page.getByLabel("Lighting").selectOption("night");
  await page.keyboard.press("0");
  await page.getByRole("button", { name: /rectangle/ }).click();
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 10, box.y + box.height - 10, { steps: 5 });
  await page.mouse.up();
  await addComment("Whole thing");
  await shot("model-night");
  await page.getByRole("button", { name: "Submit review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit anyway" }).click();
  await page.getByText("The next round will appear here").waitFor();

  const { stdout: text } = await run("wait", id);
  if (shots) await writeFile(join(shots, "model-feedback.md"), text);
  const onBody = String.raw`on mesh "Main Body", material "Red Paint"`;
  assert.match(
    text,
    new RegExp(String.raw`c1 \[surface point at \(.+\) ${onBody}, UV \(.+\)\]: Scratch this`),
  );
  assert.match(
    text,
    new RegExp(String.raw`c2 \[surface area \(brush\) around \(.+\) ${onBody}\]: Too shiny`),
  );
  assert.match(text, /c1 .+\n.+\n.+looking at \(0\.45, 1\.3\d*, 1\), daylight lighting/);
  // only the three visible sides are selected, never the back, left or bottom
  const [, rect = ""] = text.split("surface area (rect)");
  const spans = /spans \((.+)\) to \((.+)\)/.exec(rect);
  const [low = [], high = []] = [spans?.[1], spans?.[2]].map((corner) => corner?.split(", ").map(Number));
  assert.deepEqual(high, [1, 2, 1]);
  assert(low.length === 3 && low.every((value, axis) => value > [-1, 0, -1][axis]!));
  assert.match(rect, /night lighting/);

  const paths = [...text.matchAll(/marked view: (.+)/g)].map((match) => match[1] ?? "");
  assert.equal(paths.length, 3);
  for (const [index, path] of paths.entries()) {
    const bytes = await readFile(path);
    if (shots) await writeFile(join(shots, `model-path-${index}.png`), bytes);
  }

  // both rounds turn together when compared
  await writeManifest("Crate, second draft");
  const second = await run("submit", "--manifest", "models.json", "--review", id);
  assert.equal(second.code, 0, second.stderr);
  await page.getByText("Crate, second draft").waitFor();
  await page
    .getByRole("region", { name: "Comments from round 1" })
    .getByRole("button", { name: /^c2/ })
    .click();
  await page.locator('[data-testid=stage-read-only][data-status="ready"]').waitFor();
  await ready.waitFor();
  const after = await stage.boundingBox();
  assert(after);
  await page.getByRole("button", { name: /Move around/ }).click();
  await page.mouse.move(after.x + 100, after.y + 100);
  await page.mouse.down();
  await page.mouse.move(after.x + 260, after.y + 160, { steps: 8 });
  await page.mouse.up();
  await shot("model-compare");
}
