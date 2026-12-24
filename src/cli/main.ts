import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { version } from "../../package.json";
import { UserError } from "../core/errors.ts";
import { formatFeedback } from "../core/feedback.ts";
import { type Feedback, type Manifest, manifestSchema } from "../core/schema.ts";
import { dataDir, Store, slugify } from "../core/store.ts";
import { ensureServer, reviewUrl, serve, stopServer } from "../server/daemon.ts";

const HELP = `flo: submit images, 3D models, video and audio for review and get precise feedback back

usage:
  flo submit <files...> [--title TEXT] [--review ID] [--host HOST]
  flo submit --manifest FILE [--review ID] [--host HOST]
  flo wait ID [--timeout SECONDS] [--json]
  flo feedback ID [--round N] [--json]
  flo list
  flo open [ID]
  flo prune [--days N] [--dry-run]
  flo stop

submit    returns straight away with the review id and link. --review adds the next round to an existing review
wait      blocks until the user submits the latest round, then prints the feedback. Safe to rerun.
          Exits 2 if --timeout passes first, and 3 if a shader does not compile in the user's browser. Fix it, submit it
          to the same review and wait again: the round stays open, and only the broken item is replaced
feedback  prints feedback that has already been submitted
prune     deletes reviews untouched for N days (default 30)

--host 0.0.0.0 makes the server reachable from other machines, and requires the token in the link.

manifest:
  {
    "title": "Logo, first draft",
    "groups": [{
      "id": "marks",
      "title": "Logo marks",
      "mode": "review",
      "items": [{ "id": "wave", "title": "Wave", "file": "wave.png" }]
    }],
    "replies": [{ "comment": "c4", "status": "fixed", "note": "Softened the edge" }]
  }

mode      "review" (default) judges each item. "pick-one" asks the user to choose between alternatives
replies   answers comments from the previous round. status is fixed, partial or declined

Files are images (PNG, JPG, WebP, GIF), models (GLB, glTF, OBJ, FBX, STL, PLY), video (MP4, WebM) or audio (WAV, MP3,
OGG, FLAC), relative to the manifest.
A model item can list the lighting to offer, first one shown first: "lighting": ["studio", "sunset"].
Choose from studio, daylight, sunset, night and flat. Without it, all are offered.
It can also replace materials with GLSL shaders, by material name. A uniform with a min and max gets a slider,
and a hex colour gets a colour picker:
  "shaders": { "Steel": { "vertex": "a.vert", "fragment": "a.frag",
    "uniforms": { "wear": { "value": 0.3, "min": 0, "max": 1 }, "t": { "auto": "time" } } } }

Keep item ids the same between rounds, so versions can be compared. Approved items stay approved while their file is unchanged.
Data is kept in ~/.local/share/float (FLOAT_DATA_DIR). The port is 4848 if free (FLOAT_PORT).`;

const store = new Store(dataDir());

function parseWholeNumber(name: string, value: string): number {
  if (!/^\d{1,9}$/.test(value)) throw new UserError(`${name} must be a whole number`);
  return Number(value);
}

function requireId(positionals: string[]): string {
  const [id, ...rest] = positionals;
  if (!id || rest.length > 0) throw new UserError('Expected one review id. Run "flo list" to see them.');
  return id;
}

async function readManifest(path: string): Promise<Manifest> {
  const text = await readFile(path, "utf8").catch(() => {
    throw new UserError(`Cannot read ${path}`);
  });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new UserError(`${path} is not valid JSON: ${error instanceof Error ? error.message : error}`);
  }
  const result = manifestSchema.safeParse(json);
  if (!result.success) throw new UserError(`${path} is not valid:\n${z.prettifyError(result.error)}`);
  return result.data;
}

function manifestFromFiles(files: string[], title: string | undefined): Manifest {
  const used = new Set<string>();
  const items = files.map((file) => {
    const base = slugify(basename(file, extname(file)));
    let id = base;
    for (let suffix = 2; used.has(id); suffix++) id = `${base}-${suffix}`;
    used.add(id);
    return { id, file };
  });
  const name = title ?? (files.length === 1 ? basename(files[0] ?? "") : `${files.length} files`);
  return manifestSchema.parse({ title: name, groups: [{ id: "items", title: "Items", items }] });
}

function printFeedback(feedback: Feedback, json: boolean): void {
  console.log(json ? JSON.stringify(feedback, null, 2) : formatFeedback(feedback));
}

async function submit(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      manifest: { type: "string" },
      title: { type: "string" },
      review: { type: "string" },
      host: { type: "string" },
    },
  });
  if (values.manifest && (positionals.length > 0 || values.title)) {
    throw new UserError("Use either --manifest, or files with an optional --title");
  }
  if (!values.manifest && positionals.length === 0) throw new UserError("Nothing to submit");

  let manifest: Manifest;
  let baseDir = process.cwd();
  if (values.manifest) {
    const path = resolve(values.manifest);
    manifest = await readManifest(path);
    baseDir = dirname(path);
  } else {
    const title = values.title ?? (values.review && (await store.getReview(values.review)).title);
    manifest = manifestFromFiles(positionals, title);
  }

  const { review, round, unanswered, replaced } = values.review
    ? await store.addRound(values.review, manifest, baseDir)
    : { ...(await store.createReview(manifest, baseDir)), unanswered: [], replaced: [] };

  // printed first, so the id is not lost if the server fails to start
  console.log(`review: ${review.id}\nround: ${round.number}`);
  for (const item of round.groups.flatMap((group) => group.items)) {
    for (const warning of item.warnings) console.log(`warning, ${item.id}: ${warning}`);
  }
  if (replaced.length > 0) {
    console.log(
      `replaced: ${replaced.join(", ")}. Nothing else changed, as the user is still reviewing this round.`,
    );
  }
  if (unanswered.length > 0) console.log(`comments without a reply: ${unanswered.join(", ")}`);
  const server = await ensureServer(store, values.host);
  console.log(`url: ${await reviewUrl(store, server, review.id)}`);
  console.log(`\nShare the url with the user, then run: flo wait ${review.id}`);
}

async function wait(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { timeout: { type: "string" }, json: { type: "boolean", default: false } },
  });
  const id = requireId(positionals);
  const seconds = values.timeout === undefined ? null : parseWholeNumber("--timeout", values.timeout);
  const deadline = seconds === null ? Number.POSITIVE_INFINITY : Date.now() + seconds * 1000;
  await store.getReview(id);
  const round = await store.latestRound(id);

  // the user cannot submit without it, and it may have stopped since the review was created
  if (!(await store.readFeedback(id, round.number))) await ensureServer(store);

  for (;;) {
    const feedback = await store.readFeedback(id, round.number);
    if (feedback) return printFeedback(feedback, values.json);
    const problems = Object.entries(await store.readProblems(id, round.number));
    if (problems.length > 0) {
      for (const [item, message] of problems) console.error(`${item} could not be shown: ${message}`);
      console.error(
        `\nFix the shader and submit it again with --review ${id}, then run "flo wait ${id}" again. The user's comments are kept.`,
      );
      process.exitCode = 3;
      return;
    }
    if (Date.now() >= deadline) {
      console.error(`No feedback yet. Run "flo wait ${id}" again to keep waiting.`);
      process.exitCode = 2;
      return;
    }
    await Bun.sleep(400);
  }
}

async function feedback(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { round: { type: "string" }, json: { type: "boolean", default: false } },
  });
  const id = requireId(positionals);
  await store.getReview(id);
  const round = values.round
    ? await store.getRound(id, parseWholeNumber("--round", values.round))
    : await store.latestRound(id);
  const result = await store.readFeedback(id, round.number);
  if (!result) throw new UserError(`Round ${round.number} of ${id} has not been reviewed yet`);
  printFeedback(result, values.json);
}

async function list(args: string[]): Promise<void> {
  parseArgs({ args });
  const reviews = await store.list();
  if (reviews.length === 0) console.log("No reviews yet");
  for (const review of reviews) {
    console.log(`${review.id}  round ${review.round}  ${review.status}  ${review.title}`);
  }
}

async function openReview(args: string[]): Promise<void> {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const id = positionals.length > 0 ? requireId(positionals) : undefined;
  if (id) await store.getReview(id);
  const url = await reviewUrl(store, await ensureServer(store), id);
  console.log(url);
  const [command = "", ...rest] =
    process.platform === "darwin"
      ? ["open"]
      : process.platform === "win32"
        ? ["rundll32", "url.dll,FileProtocolHandler"]
        : ["xdg-open"];
  const child = spawn(command, [...rest, url], { detached: true, stdio: "ignore" });
  child.on("error", () => console.error("Could not open a browser. Open the link above instead."));
  child.unref();
}

async function prune(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: { days: { type: "string", default: "30" }, "dry-run": { type: "boolean", default: false } },
  });
  const cutoff = Date.now() - parseWholeNumber("--days", values.days) * 24 * 60 * 60 * 1000;
  const old = (await store.list()).filter((review) => Date.parse(review.updatedAt) < cutoff);
  for (const review of old) {
    if (!values["dry-run"]) await store.remove(review.id);
    console.log(`${values["dry-run"] ? "would delete" : "deleted"} ${review.id}  ${review.title}`);
  }
  if (old.length === 0) console.log("Nothing to delete");
}

async function stop(args: string[]): Promise<void> {
  parseArgs({ args });
  console.log((await stopServer(store)) ? "Stopped" : "Not running");
}

async function runServer(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { host: { type: "string", default: "localhost" } } });
  await serve(store, values.host);
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
  submit,
  wait,
  feedback,
  list,
  open: openReview,
  prune,
  stop,
  serve: runServer,
};

async function main(): Promise<void> {
  const [name, ...args] = process.argv.slice(2);
  if (!name || name === "help" || name === "--help" || name === "-h" || args.includes("--help")) {
    console.log(HELP);
    return;
  }
  if (name === "--version") {
    console.log(version);
    return;
  }
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) throw new UserError(`Unknown command "${name}". Run "flo --help".`);
  await command(args);
}

try {
  await main();
} catch (error) {
  const isUsage = error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE");
  if (!(error instanceof UserError) && !isUsage) throw error;
  console.error(`flo: ${error.message}`);
  process.exitCode = 1;
}
