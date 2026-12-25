// reviews a box whose size is known, so that marks on it can be checked exactly
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { BoxGeometry } from "three";

export type Context = {
  dir: string;
  shots: string | undefined;
  page: Page;
  run: (...args: string[]) => Promise<{ stdout: string; stderr: string; code: number }>;
  shot: (name: string) => Promise<void>;
};

// waits for the loading screen to go
export const uncover = (page: Page) => page.locator("#loading").waitFor({ state: "detached" });

// 2 units wide, standing on the ground, with its buffer and texture in separate files
export async function writeBox(dir: string, name: string, slides = false): Promise<void> {
  const geometry = new BoxGeometry(2, 2, 2);
  const { position, normal, uv } = geometry.attributes;
  const { index } = geometry;
  assert(position && normal && uv && index);
  // a second along the x axis for every unit
  const slide = [new Float32Array([0, 2]), new Float32Array([0, 1, 0, 2, 1, 0])];
  const arrays = [position.array, normal.array, uv.array, index.array, ...(slides ? slide : [])];
  const parts = arrays.map((array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength));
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
      ...(slides ? [{ ...accessor(4, "SCALAR", 2), min: [0], max: [2] }, accessor(5, "VEC3", 2)] : []),
    ],
    ...(slides && {
      animations: [
        {
          name: "Slide",
          channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
          samplers: [{ input: 4, output: 5 }],
        },
      ],
    }),
  };
  await writeFile(join(dir, `${name}.gltf`), JSON.stringify(gltf));
}

const VERTEX = `// moves the box sideways, so the true position of everything is known
uniform float push;
varying vec3 vNormal;
void main() {
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position + vec3(push, 0.0, 0.0), 1.0);
}`;
const FRAGMENT = `uniform float wear;
uniform float uTime;
uniform vec3 tint;
uniform vec3 sun;
uniform vec3 sunColor;
uniform vec3 ambient;
varying vec3 vNormal;
void main() {
  vec3 light = ambient + sunColor * max(dot(vNormal, sun), 0.0) / 3.14;
  gl_FragColor = vec4(mix(tint, vec3(1.0), wear * (0.5 + 0.5 * sin(uTime * 3.0))) * light, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export async function reviewShaders({ dir, shots, page, run, shot }: Context): Promise<void> {
  await writeBox(dir, "shaded");
  await writeFile(join(dir, "push.vert"), VERTEX);
  await writeFile(join(dir, "wear.frag"), FRAGMENT);
  await writeFile(join(dir, "broken.frag"), "void main() {\n  gl_FragColor = oops;\n}");
  const uniforms = {
    push: { value: 0.5, min: 0, max: 1 },
    wear: { value: 0.2, min: 0, max: 1, step: 0.1 },
    uTime: { auto: "time" },
    tint: { value: "#2266cc" },
    sun: { auto: "sunDirection" },
    sunColor: { auto: "sunColor" },
    ambient: { auto: "ambientColor" },
  };
  const items = [
    {
      ...{ id: "shaded", title: "Shaded", file: "shaded.gltf" },
      shaders: { "Red Paint": { vertex: "push.vert", fragment: "wear.frag", uniforms } },
    },
    {
      ...{ id: "broken", title: "Broken", file: "shaded.gltf" },
      shaders: { "*": { fragment: "broken.frag" } },
    },
  ];
  const manifest = { title: "Shaders", groups: [{ id: "all", title: "All", items }] };
  await writeFile(join(dir, "shaders.json"), JSON.stringify(manifest));
  const submitted = await run("submit", "--manifest", "shaders.json");
  assert.equal(submitted.code, 0, submitted.stderr);
  const id = /review: (\S+)/.exec(submitted.stdout)?.[1] ?? "";
  await page.goto(/url: (\S+)/.exec(submitted.stdout)?.[1] ?? "");
  await uncover(page);
  const ready = page.locator('[data-testid=stage][data-status="ready"]');
  await ready.waitFor();

  // the picture changes by itself until it is paused
  const stage = page.getByTestId("stage");
  const look = async () => (await stage.screenshot()).toString("base64");
  const moving = await look();
  await page.waitForTimeout(300);
  assert.notEqual(await look(), moving);
  await page.getByRole("button", { name: "Pause" }).click();
  await page.waitForTimeout(200);
  const still = await look();
  await page.waitForTimeout(300);
  assert.equal(await look(), still);

  // sliders change what is shown, and can be reset
  const wear = page.getByRole("slider", { name: "wear of Red Paint" });
  await wear.fill("0.8");
  await page.waitForTimeout(100);
  assert.notEqual(await look(), still);
  await page.getByRole("button", { name: "Reset wear to 0.2" }).click();
  await wear.fill("0.6");
  const colored = await look();
  await page.getByLabel("tint of Red Paint").fill("#ff8800");
  await page.waitForTimeout(100);
  assert.notEqual(await look(), colored);

  const box = await stage.boundingBox();
  assert(box);
  await page.getByRole("button", { name: "Play" }).click();
  await page.keyboard.press("b");
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  // marking stops on the moment that was marked
  await page.getByRole("button", { name: "Play" }).waitFor();
  await page.getByRole("textbox", { name: "Comment", exact: true }).fill("Worn here");
  await page.getByRole("button", { name: "Add comment" }).click();
  await page.getByText("Worn here").waitFor();
  await shot("shader-marked");
  // the mark moves along with the surface
  const pin = stage.getByRole("button", { name: "Comment c1" });
  const pinBefore = await pin.boundingBox();
  await page.getByRole("slider", { name: "push of Red Paint" }).fill("0");
  await page.waitForTimeout(200);
  const pinAfter = await pin.boundingBox();
  assert(pinBefore && pinAfter && pinAfter.x < pinBefore.x - 40, JSON.stringify([box, pinBefore, pinAfter]));
  await shot("shader-moved");

  await page.keyboard.press("j");
  await page.getByText(/fragment shader does not compile. line 2: 'oops'/).waitFor();
  await page.getByText("Your agent has been told").waitFor();
  await shot("shader-broken");

  // the agent hears about it at once, and its fix appears without losing what the user has done
  const told = await run("wait", id);
  assert.equal(told.code, 3);
  assert.match(
    told.stderr,
    /broken could not be shown: The fragment shader does not compile\. line 2: 'oops'/,
  );
  await writeFile(join(dir, "broken.frag"), "void main() {\n  gl_FragColor = vec4(0.0, 0.5, 0.2, 1.0);\n}");
  const fixed = await run("submit", "--manifest", "shaders.json", "--review", id);
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.match(fixed.stdout, /round: 1\nreplaced: broken\./);
  await ready.waitFor();
  assert.equal(await page.getByText("could not be displayed").count(), 0);
  await shot("shader-fixed");
  assert.equal((await run("wait", id, "--timeout", "0")).code, 2);
  await page.keyboard.press("k");
  await page.getByText("Worn here").waitFor();

  await page.getByRole("button", { name: "Submit review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit anyway" }).click();
  await page.getByText("The next round will appear here").waitFor();
  const { stdout: text } = await run("wait", id);
  if (shots) await writeFile(join(shots, "shader-feedback.md"), text);
  assert.match(text, /Tuned: wear of "Red Paint" from 0\.2 to 0\.6/);
  assert.match(text, /Tuned: tint of "Red Paint" from #2266cc to #ff8800/);
  assert.match(text, /Tuned: push of "Red Paint" from 0\.5 to 0/);
  assert.match(text, /studio lighting, shader time [\d.]+s/);
  // the position is on the mesh itself, and where it was seen is half a unit to the side
  const numbers = (pattern: RegExp) => pattern.exec(text)?.[1]?.split(", ").map(Number) ?? [];
  const position = numbers(/around \((.+?)\)/);
  const shown = numbers(/seen at \((.+?)\), moved/);
  const distances = shown.map((value, axis) => value - (position[axis] ?? 0));
  assert.equal(distances.length, 3);
  assert(
    distances.every((value, axis) => Math.abs(value - (axis === 0 ? 0.5 : 0)) < 0.01),
    text,
  );
  const picture = /marked view: (.+)/.exec(text)?.[1] ?? "";
  if (shots) await writeFile(join(shots, "shader-path.png"), await readFile(picture));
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
  await uncover(page);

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
  assert.match(text, /c1 .+\n.+\n.+looking at \(0\.4\d+, 1\.3\d*, 1\), daylight lighting/);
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
