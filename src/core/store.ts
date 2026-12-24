import { randomBytes, randomUUID } from "node:crypto";
import { link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import { UserError } from "./errors.ts";
import { buildFeedback } from "./feedback.ts";
import { sniffImage } from "./image.ts";
import { readMedia } from "./media.ts";
import { collectResources, type Resource, sniffModel } from "./model.ts";
import {
  type Draft,
  draftSchema,
  EMPTY_DRAFT,
  type Feedback,
  feedbackSchema,
  type Group,
  ID_PATTERN,
  type Item,
  LIGHTING,
  type Manifest,
  type PastRound,
  type Review,
  type ReviewSummary,
  type ReviewView,
  type Round,
  reviewSchema,
  roundSchema,
} from "./schema.ts";
import { collectShaders } from "./shader.ts";
import { applyTuning, findSlider, isSame } from "./tuning.ts";
import { findPick, verdictFor } from "./verdicts.ts";

export function dataDir(): string {
  if (process.env.FLOAT_DATA_DIR) return resolve(process.env.FLOAT_DATA_DIR);
  const xdg = process.env.XDG_DATA_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local/share"), "float");
}

export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  return slug || "untitled";
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
  try {
    return schema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2));
  await rename(temporary, path);
}

type ItemFiles = Pick<Item, "asset" | "kind" | "lighting" | "resources" | "shaders" | "timing" | "warnings">;

// decides what an item is from its content, and adds every file it needs to `files`
async function prepareItem(
  item: Manifest["groups"][number]["items"][number],
  source: string,
  baseDir: string,
  bytes: Buffer,
  files: Map<string, Buffer>,
): Promise<ItemFiles> {
  const image = sniffImage(bytes);
  const flat = image
    ? { kind: "image" as const, extension: image, timing: null }
    : // models come first, since a few of them could pass for something else
      sniffModel(bytes, source)
      ? null
      : readMedia(bytes, source);
  if (flat) {
    if (item.lighting || item.shaders) {
      throw new UserError(`${source} is not a model, so it cannot have lighting or shaders`);
    }
    const { kind, extension, timing } = flat;
    const asset = `${item.id}.${extension}`;
    files.set(asset, bytes);
    return { asset, kind, timing, lighting: [], resources: {}, shaders: [], warnings: [] };
  }

  const model = sniffModel(bytes, source);
  if (!model) {
    throw new UserError(
      `${source} is not something float can show. It takes images (PNG, JPG, WebP, GIF), models (GLB, glTF, OBJ, FBX, STL, PLY), video (MP4, WebM) and audio (WAV, MP3, OGG, FLAC).`,
    );
  }
  const asset = `${item.id}.${model}`;
  files.set(asset, bytes);
  const store = (resource: Pick<Resource, "extension" | "bytes">) => {
    const name = `${item.id}.r${files.size - 1}.${resource.extension}`;
    files.set(name, resource.bytes);
    return name;
  };
  const { resources, materials, warnings } = await collectResources(source, bytes, model);
  const names = resources.map((resource) => [resource.uri, store(resource)] as const);
  const shaders = await collectShaders(item.shaders ?? {}, materials, baseDir, store);
  const lighting = item.lighting ?? [...LIGHTING];
  return {
    asset,
    kind: "model",
    timing: null,
    lighting,
    resources: Object.fromEntries(names),
    shaders,
    warnings,
  };
}

// the cli and the server share this directory, so every write has to appear atomically
export class Store {
  constructor(readonly root: string) {}

  private reviewDir(id: string): string {
    if (!ID_PATTERN.test(id)) throw new UserError(`"${id}" is not a review id`);
    return join(this.root, "reviews", id);
  }

  roundDir(id: string, round: number): string {
    return join(this.reviewDir(id), "rounds", String(round));
  }

  async createReview(manifest: Manifest, baseDir: string): Promise<{ review: Review; round: Round }> {
    if (manifest.replies.length > 0) {
      throw new UserError("A new review has no comments to reply to. Use --review to add a round.");
    }
    const id = `${slugify(manifest.title)}-${randomBytes(3).toString("hex")}`;
    const review: Review = { id, title: manifest.title, createdAt: new Date().toISOString() };
    const staging = await this.createStaging();
    try {
      await mkdir(join(staging, "rounds"));
      const round = await this.writeRound(join(staging, "rounds/1"), 1, manifest, baseDir);
      await writeJson(join(staging, "review.json"), review);
      await mkdir(join(this.root, "reviews"), { recursive: true, mode: 0o700 });
      await rename(staging, this.reviewDir(id));
      return { review, round };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async addRound(
    id: string,
    manifest: Manifest,
    baseDir: string,
  ): Promise<{ review: Review; round: Round; unanswered: string[] }> {
    const review = await this.getReview(id);
    const latest = await this.latestRound(id);
    if (!(await this.readFeedback(id, latest.number))) {
      throw new UserError(
        `Round ${latest.number} of ${id} has not been reviewed yet. Run "flo wait ${id}" first.`,
      );
    }
    const past = await this.pastRound(id, latest);
    const asked = past.draft.comments.map((_, index) => `c${past.firstComment + index}`);
    const answered = new Set(manifest.replies.map(({ comment }) => comment));
    const unknown = [...answered].filter((comment) => !asked.includes(comment));
    if (unknown.length > 0) {
      throw new UserError(`Round ${latest.number} has no comment called ${unknown.join(", ")}`);
    }

    const staging = await this.createStaging();
    try {
      const number = latest.number + 1;
      const previous = { reviewId: id, past };
      const round = await this.writeRound(join(staging, "round"), number, manifest, baseDir, previous);
      await rename(join(staging, "round"), this.roundDir(id, number));
      return { review, round, unanswered: asked.filter((comment) => !answered.has(comment)) };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  private async pastRound(id: string, round: Round): Promise<PastRound> {
    return {
      round,
      draft: await this.readDraft(id, round.number),
      firstComment: await this.firstComment(id, round.number),
    };
  }

  // approval belongs to the exact file the user saw, so any change to it needs a new review
  private async isStillApproved(
    id: string,
    past: PastRound,
    itemId: string,
    next: ItemFiles,
    files: Map<string, Buffer>,
  ): Promise<boolean> {
    const group = past.round.groups.find(({ items }) => items.some((item) => item.id === itemId));
    const item = group?.items.find((entry) => entry.id === itemId);
    if (!group || !item) return false;
    const isAccepted =
      group.mode === "pick-one"
        ? findPick(past.draft, group) === item
        : verdictFor(past.draft, past.round.groups, { kind: "item", id: itemId })?.decision === "approved";
    if (!isAccepted) return false;
    if (!isDeepStrictEqual(item.resources, next.resources) || item.asset !== next.asset) return false;
    // applying the values the user chose is what they approved, so that does not count as a change
    if (!isDeepStrictEqual(applyTuning(item, past.draft.tuning), next.shaders)) return false;
    const unchanged = await Promise.all(
      [...files].map(async ([asset, bytes]) =>
        bytes.equals(await readFile(join(this.roundDir(id, past.round.number), "files", asset))),
      ),
    );
    return unchanged.every(Boolean);
  }

  private async createStaging(): Promise<string> {
    const staging = join(this.root, "staging", randomUUID());
    await mkdir(staging, { recursive: true, mode: 0o700 });
    return staging;
  }

  private async writeRound(
    dir: string,
    number: number,
    manifest: Manifest,
    baseDir: string,
    previous?: { reviewId: string; past: PastRound },
  ): Promise<Round> {
    await mkdir(join(dir, "files"), { recursive: true });
    await mkdir(join(dir, "attachments"));
    await mkdir(join(dir, "marked"));

    const groups: Group[] = [];
    for (const group of manifest.groups) {
      const items = [];
      for (const item of group.items) {
        const source = resolve(baseDir, item.file);
        const bytes = await readFile(source).catch((error) => {
          throw new UserError(`Cannot read ${source}${isMissing(error) ? ": file not found" : ""}`);
        });
        const files = new Map<string, Buffer>();
        const details = await prepareItem(item, source, baseDir, bytes, files);
        for (const [asset, content] of files) await writeFile(join(dir, "files", asset), content);
        const carried =
          group.mode === "review" &&
          previous !== undefined &&
          (await this.isStillApproved(previous.reviewId, previous.past, item.id, details, files));
        items.push({ id: item.id, title: item.title ?? basename(source), source, ...details, carried });
      }
      groups.push({ id: group.id, title: group.title ?? group.id, mode: group.mode, items });
    }

    const round: Round = {
      number,
      title: manifest.title,
      submittedAt: new Date().toISOString(),
      groups,
      replies: manifest.replies,
    };
    await writeJson(join(dir, "round.json"), round);
    return round;
  }

  async getReview(id: string): Promise<Review> {
    const review = await readJson(join(this.reviewDir(id), "review.json"), reviewSchema);
    if (!review) throw new UserError(`No review called "${id}". Run "flo list" to see them.`);
    return review;
  }

  async latestRound(id: string): Promise<Round> {
    const names = await readdir(join(this.reviewDir(id), "rounds"));
    return this.getRound(id, Math.max(...names.map(Number)));
  }

  async getRound(id: string, number: number): Promise<Round> {
    const round = await readJson(join(this.roundDir(id, number), "round.json"), roundSchema);
    if (!round) throw new UserError(`Review ${id} has no round ${number}`);
    return round;
  }

  async view(id: string): Promise<ReviewView> {
    const review = await this.getReview(id);
    const round = await this.latestRound(id);
    const feedback = await this.readFeedback(id, round.number);
    return {
      id,
      title: review.title,
      round,
      draft: await this.readDraft(id, round.number),
      firstComment: await this.firstComment(id, round.number),
      sentAt: feedback?.submittedAt ?? null,
      previous: round.number > 1 ? await this.pastRound(id, await this.getRound(id, round.number - 1)) : null,
    };
  }

  // comment ids keep counting across rounds, so "c4" means one comment for the whole review
  private async firstComment(id: string, round: number): Promise<number> {
    if (round === 1) return 1;
    return (await this.readFeedback(id, round - 1))?.nextComment ?? 1;
  }

  private async readDraft(id: string, round: number): Promise<Draft> {
    return (await readJson(join(this.roundDir(id, round), "draft.json"), draftSchema)) ?? EMPTY_DRAFT;
  }

  private async assertOpen(id: string, number: number): Promise<Round> {
    const round = await this.getRound(id, number);
    if (await this.readFeedback(id, number))
      throw new UserError("This round has already been submitted", 409);
    return round;
  }

  async writeDraft(id: string, round: number, draft: Draft): Promise<void> {
    await this.assertOpen(id, round);
    await writeJson(join(this.roundDir(id, round), "draft.json"), draft);
  }

  async saveAttachment(id: string, round: number, bytes: Uint8Array): Promise<string> {
    await this.assertOpen(id, round);
    const extension = sniffImage(bytes);
    if (!extension) throw new UserError("Attachments must be PNG, JPG or WebP images");
    const asset = `${randomUUID()}.${extension}`;
    await writeFile(join(this.roundDir(id, round), "attachments", asset), bytes);
    return asset;
  }

  async submitFeedback(
    id: string,
    number: number,
    draft: Draft,
    marked: Map<string, Uint8Array>,
  ): Promise<Feedback> {
    const review = await this.getReview(id);
    const round = await this.assertOpen(id, number);
    const dir = this.roundDir(id, number);
    this.assertTargetsExist(round, draft);

    const attachments = new Set(await readdir(join(dir, "attachments")));
    const used = draft.comments.flatMap(({ attachments, capture }) => [...attachments, capture ?? []].flat());
    if (used.some((asset) => !attachments.has(asset))) {
      throw new UserError("An attachment is missing");
    }

    const markedPaths = new Map<string, string>();
    for (const { key } of draft.comments) {
      const bytes = marked.get(key);
      if (!bytes) continue;
      if (sniffImage(bytes) !== "png") throw new UserError("Marked views must be PNG images");
      const path = join(dir, "marked", `${key}.png`);
      await writeFile(path, bytes);
      markedPaths.set(key, path);
    }

    const feedback = buildFeedback({
      review,
      round,
      draft,
      firstComment: await this.firstComment(id, number),
      submittedAt: new Date().toISOString(),
      attachmentPath: (asset) => join(dir, "attachments", asset),
      markedPath: ({ key, capture }) =>
        capture ? join(dir, "attachments", capture) : (markedPaths.get(key) ?? null),
    });
    await writeJson(join(dir, "draft.json"), draft);

    // link fails if the file exists, so two tabs cannot both submit
    const temporary = join(dir, `feedback.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(feedback, null, 2));
    try {
      await link(temporary, join(dir, "feedback.json"));
    } catch {
      throw new UserError("This round has already been submitted", 409);
    } finally {
      await rm(temporary);
    }
    return feedback;
  }

  private assertTargetsExist(round: Round, draft: Draft): void {
    const keys = new Set([
      "batch",
      ...round.groups.flatMap((group) => [`group:${group.id}`, ...group.items.map(({ id }) => `item:${id}`)]),
    ]);
    const used = [
      ...Object.keys(draft.verdicts),
      ...draft.comments.map(({ target }) =>
        target.kind === "batch" ? "batch" : `${target.kind}:${target.id}`,
      ),
    ];
    if (used.some((key) => !keys.has(key))) {
      throw new UserError("The review refers to something that is not in this round");
    }
    const items = round.groups.flatMap((group) => group.items);
    draft.tuning.forEach((entry, index) => {
      const slider = findSlider(
        items.find(({ id }) => id === entry.item),
        entry.material,
        entry.uniform,
      );
      const isRepeated = draft.tuning.findIndex((other) => isSame(other, entry)) !== index;
      if (!slider || isRepeated || entry.value < slider.min || entry.value > slider.max) {
        throw new UserError("The review has a value that does not fit its slider");
      }
    });
    for (const group of round.groups) {
      const decisions = group.items.flatMap(({ id }) => draft.verdicts[`item:${id}`]?.decision ?? []);
      const picks = decisions.filter((decision) => decision === "picked").length;
      const isValid = group.mode === "pick-one" ? picks === decisions.length && picks <= 1 : picks === 0;
      if (!isValid) throw new UserError("The review has a verdict that does not fit its group");
    }
  }

  async readFeedback(id: string, round: number): Promise<Feedback | null> {
    return readJson(join(this.roundDir(id, round), "feedback.json"), feedbackSchema);
  }

  async list(): Promise<ReviewSummary[]> {
    const ids = await readdir(join(this.root, "reviews")).catch((error) => {
      if (isMissing(error)) return [];
      throw error;
    });
    const summaries = await Promise.all(
      ids
        .filter((id) => ID_PATTERN.test(id))
        .map(async (id): Promise<ReviewSummary> => {
          const review = await this.getReview(id);
          const round = await this.latestRound(id);
          const dir = this.roundDir(id, round.number);
          const feedback = await this.readFeedback(id, round.number);
          const draft = await stat(join(dir, "draft.json")).catch(() => null);
          return {
            id,
            title: review.title,
            round: round.number,
            updatedAt: feedback?.submittedAt ?? draft?.mtime.toISOString() ?? round.submittedAt,
            status: feedback ? "reviewed" : "awaiting review",
          };
        }),
    );
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async remove(id: string): Promise<void> {
    await rm(this.reviewDir(id), { recursive: true });
  }
}
