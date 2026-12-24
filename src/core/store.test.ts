import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatFeedback } from "./feedback.ts";
import { type Comment, type Draft, EMPTY_DRAFT, manifestSchema, type Round } from "./schema.ts";
import { Store } from "./store.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const manifest = manifestSchema.parse({
  title: "Sword",
  groups: [{ id: "sword", items: [{ id: "blade", file: "blade.png" }] }],
});
const comment = (change: Partial<Comment>): Comment => ({
  key: crypto.randomUUID(),
  target: { kind: "batch" },
  anchor: null,
  span: null,
  text: "",
  attachments: [],
  capture: null,
  ...change,
});

let dir: string;
let store: Store;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "float-test-"));
  store = new Store(join(dir, "data"));
  await writeFile(join(dir, "blade.png"), PNG);
});
afterEach(() => rm(dir, { recursive: true }));

describe("store", () => {
  test("keeps its own copy of submitted files", async () => {
    const { review } = await store.createReview(manifest, dir);
    await writeFile(join(dir, "blade.png"), "overwritten");
    const copy = await readFile(join(store.roundDir(review.id, 1), "files/blade.png"));
    expect(copy.equals(PNG)).toBe(true);
  });

  test("reports what each comment points at", async () => {
    const { review } = await store.createReview(manifest, dir);
    const asset = await store.saveAttachment(review.id, 1, PNG);
    const marked = comment({
      target: { kind: "item", id: "blade" },
      anchor: {
        kind: "image",
        shape: { type: "rect", x: 10, y: 20, width: 30, height: 40 },
        image: { width: 100, height: 200 },
      },
      text: "Make this seamless",
      attachments: [asset],
    });
    const draft: Draft = {
      verdicts: { "item:blade": { decision: "denied", message: "Close" } },
      comments: [comment({ text: "Good overall" }), marked],
      tuning: [],
    };
    const text = formatFeedback(
      await store.submitFeedback(review.id, 1, draft, new Map([[marked.key, PNG]])),
    );
    expect(text).toContain("- c1: Good overall");
    expect(text).toContain("- c2 [rect (10, 20) to (40, 60) of 100x200]: Make this seamless");
    expect(text).toContain("Verdict: denied\nMessage: Close");
    expect(text).toContain(join(store.roundDir(review.id, 1), "marked", `${marked.key}.png`));
    expect(text).toContain(join(store.roundDir(review.id, 1), "attachments", asset));
  });

  test("comment ids continue into the next round", async () => {
    const { review } = await store.createReview(manifest, dir);
    await store.submitFeedback(
      review.id,
      1,
      { verdicts: {}, comments: [comment({ text: "x" })], tuning: [] },
      new Map(),
    );
    const { round } = await store.addRound(review.id, manifest, dir);
    expect(round.number).toBe(2);
    expect((await store.view(review.id)).firstComment).toBe(2);
  });

  test("approval carries over until the file changes", async () => {
    const { review } = await store.createReview(manifest, dir);
    const approve: Draft = {
      verdicts: { batch: { decision: "approved", message: "" } },
      comments: [],
      tuning: [],
    };
    const isCarried = (round: Round) => round.groups[0]?.items[0]?.carried;
    await store.submitFeedback(review.id, 1, approve, new Map());
    expect(isCarried((await store.addRound(review.id, manifest, dir)).round)).toBe(true);

    // nothing decided this time, so the earlier approval still stands
    const feedback = await store.submitFeedback(review.id, 2, EMPTY_DRAFT, new Map());
    expect(feedback.verdict).toBe("approved");
    expect(formatFeedback(feedback)).toContain("Verdict: approved (in an earlier round, file unchanged)");

    await writeFile(join(dir, "blade.png"), Buffer.concat([PNG, Buffer.from([0])]));
    expect(isCarried((await store.addRound(review.id, manifest, dir)).round)).toBe(false);
  });

  test("points out when an earlier approval is reversed", async () => {
    const { review } = await store.createReview(manifest, dir);
    const judge = (decision: "approved" | "denied"): Draft => ({
      verdicts: { "item:blade": { decision, message: "" } },
      comments: [],
      tuning: [],
    });
    await store.submitFeedback(review.id, 1, judge("approved"), new Map());
    await store.addRound(review.id, manifest, dir);
    const feedback = await store.submitFeedback(review.id, 2, judge("denied"), new Map());
    expect(formatFeedback(feedback)).toContain(
      "Verdict: denied (approved in an earlier round, file unchanged)",
    );
  });

  test("replies must match comments, and missing ones are reported", async () => {
    const { review } = await store.createReview(manifest, dir);
    const comments = [comment({ text: "one" }), comment({ text: "two" })];
    await store.submitFeedback(review.id, 1, { verdicts: {}, comments, tuning: [] }, new Map());
    const reply = (id: string) => ({
      ...manifest,
      replies: [{ comment: id, status: "fixed" as const, note: "" }],
    });
    expect(store.addRound(review.id, reply("c9"), dir)).rejects.toThrow("has no comment called c9");
    expect(store.createReview(reply("c1"), dir)).rejects.toThrow("no comments to reply to");
    expect((await store.addRound(review.id, reply("c1"), dir)).unanswered).toEqual(["c2"]);
  });

  test("reports which alternative was picked", async () => {
    const items = ["a", "b"].map((id) => ({ id, file: "blade.png" }));
    const options = manifestSchema.parse({
      title: "Logos",
      groups: [{ id: "logos", mode: "pick-one", items }],
    });
    const { review } = await store.createReview(options, dir);
    const choose = (decision: "approved" | "picked"): Draft => ({
      verdicts: { "item:a": { decision, message: "" } },
      comments: [],
      tuning: [],
    });
    expect(store.submitFeedback(review.id, 1, choose("approved"), new Map())).rejects.toThrow("does not fit");
    const feedback = await store.submitFeedback(review.id, 1, choose("picked"), new Map());
    expect(feedback.groups[0]?.items.map((item) => item.verdict)).toEqual(["picked", "not picked"]);
    expect(formatFeedback(feedback)).toContain("## Group logos: logos\n\nVerdict: picked a");
  });

  test("refuses a new round until the last one is reviewed", async () => {
    const { review } = await store.createReview(manifest, dir);
    expect(store.addRound(review.id, manifest, dir)).rejects.toThrow("has not been reviewed yet");
  });

  test("a round can only be submitted once, and is then closed", async () => {
    const { review } = await store.createReview(manifest, dir);
    const results = await Promise.allSettled([
      store.submitFeedback(review.id, 1, EMPTY_DRAFT, new Map()),
      store.submitFeedback(review.id, 1, EMPTY_DRAFT, new Map()),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(store.writeDraft(review.id, 1, EMPTY_DRAFT)).rejects.toThrow("already been submitted");
  });

  test("rejects files that are not images and leaves nothing behind", async () => {
    await writeFile(join(dir, "blade.png"), "not an image");
    expect(store.createReview(manifest, dir)).rejects.toThrow("is not something float can show");
    expect(await store.list()).toEqual([]);
  });

  test("rejects ids that could escape the data directory", async () => {
    expect(store.getReview("../../etc")).rejects.toThrow("is not a review id");
  });
});

test("the manifest rejects repeated item ids and unsupported fields", () => {
  const items = [{ id: "a", file: "a.png" }];
  const parse = (value: unknown) => manifestSchema.safeParse(value).success;
  expect(parse({ title: "x", groups: [{ id: "one", items }] })).toBe(true);
  expect(
    parse({
      title: "x",
      groups: [
        { id: "one", items },
        { id: "two", items },
      ],
    }),
  ).toBe(false);
  expect(parse({ title: "x", groups: [{ id: "one", mode: "pick-one", items }] })).toBe(false);
  const withAudio = [{ id: "a", file: "a.glb", audio: "a.wav" }];
  expect(parse({ title: "x", groups: [{ id: "one", items: withAudio }] })).toBe(false);
});
