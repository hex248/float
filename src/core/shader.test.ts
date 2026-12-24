import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatFeedback } from "./feedback.ts";
import { type Draft, manifestSchema } from "./schema.ts";
import { Store } from "./store.ts";

let dir: string;
let store: Store;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "float-test-"));
  store = new Store(join(dir, "data"));
  await writeFile(
    join(dir, "a.gltf"),
    JSON.stringify({ asset: { version: "2.0" }, materials: [{ name: "Steel" }] }),
  );
  await writeFile(join(dir, "steel.frag"), "uniform float wear;\nvoid main() { gl_FragColor = vec4(wear); }");
});
afterEach(() => rm(dir, { recursive: true }));

const parse = (wear: object, shader: object = {}, material = "Steel") =>
  manifestSchema.parse({
    title: "Sword",
    groups: [
      {
        id: "sword",
        items: [
          {
            id: "blade",
            file: "a.gltf",
            shaders: { [material]: { fragment: "steel.frag", uniforms: { wear }, ...shader } },
          },
        ],
      },
    ],
  });
const wear = (value: number) => ({ value, min: 0, max: 1 });
const draft = (value: number): Draft => ({
  verdicts: { "item:blade": { decision: "approved", message: "" } },
  comments: [],
  tuning: [{ item: "blade", material: "Steel", uniform: "wear", value }],
});

describe("shaders", () => {
  test("mistakes are reported to the agent when submitting", async () => {
    const submit = (...args: Parameters<typeof parse>) => store.createReview(parse(...args), dir);
    expect(submit(wear(0.3), {}, "Stel")).rejects.toThrow('The model has: "Steel"');
    expect(submit(wear(0.3), { uniforms: { shine: wear(0) } })).rejects.toThrow("never declare");
    expect(submit(wear(0.3), { vertex: "gone.vert" })).rejects.toThrow("Cannot read");
    await writeFile(join(dir, "raw.frag"), "#version 300 es\nvoid main() {}");
    expect(submit(wear(0.3), { fragment: "raw.frag" })).rejects.toThrow("#version");
    await writeFile(join(dir, "commented.frag"), "// void main() {}");
    expect(submit(wear(0.3), { fragment: "commented.frag" })).rejects.toThrow("no main");
    expect(() => parse(wear(2))).toThrow("between min and max");
    expect(() => parse({ value: 1, min: 0 })).toThrow("both min and max");
  });

  test("tuned values are reported, and using them keeps the approval", async () => {
    const { review } = await store.createReview(parse(wear(0.3)), dir);
    const feedback = await store.submitFeedback(review.id, 1, draft(0.45), new Map());
    expect(formatFeedback(feedback)).toContain('Tuned: wear of "Steel" from 0.3 to 0.45');

    const applied = await store.addRound(review.id, parse(wear(0.45)), dir);
    expect(applied.round.groups[0]?.items[0]?.carried).toBe(true);
  });

  test("ignoring a tuned value, or editing the shader, resets the approval", async () => {
    const isCarried = async (value: number) => {
      const { review } = await store.createReview(parse(wear(0.3)), dir);
      await store.submitFeedback(review.id, 1, draft(0.45), new Map());
      if (value === 0.45) await writeFile(join(dir, "steel.frag"), "uniform float wear;\nvoid main() {}");
      return (await store.addRound(review.id, parse(wear(value)), dir)).round.groups[0]?.items[0]?.carried;
    };
    expect(await isCarried(0.3)).toBe(false);
    expect(await isCarried(0.45)).toBe(false);
  });

  test("refuses values outside the slider", async () => {
    const { review } = await store.createReview(parse(wear(0.3)), dir);
    expect(store.submitFeedback(review.id, 1, draft(2), new Map())).rejects.toThrow("does not fit");
  });
});
