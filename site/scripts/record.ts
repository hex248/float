// records the app for the highlight video: bun site/scripts/record.ts <folder>
// the folder has the work to review in assets/v1 and assets/v2, and gets take.mp4 and cuts.json
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { $ } from "bun";
import { chromium, type Locator } from "playwright-core";
import filmPage from "./film.html";
import { CHROMIUM, type Cut, GPU, lengthOf, VOICES } from "./film.ts";
import type { Film } from "./film-page.ts";

if (!process.argv[2]) throw new Error("usage: bun site/scripts/record.ts <folder>");
const folder = resolve(process.argv[2]);
// recordings ignore the scale of an emulated screen, so the real window is scaled. its bars take up some of the height,
// and what is left over is cropped off
const WINDOW = ["--force-device-scale-factor=1.3333", "--window-size=1440,896"];

const scratch = await mkdtemp(join(tmpdir(), "float-film-"));
const env = { ...process.env, FLOAT_DATA_DIR: join(scratch, "data"), FLOAT_PORT: "4977" };
const flo = async (version: string, ...args: string[]) =>
  (await $`${import.meta.dir}/../../dist/flo ${args}`.cwd(`${folder}/assets/${version}`).env(env).text())
    .replaceAll(`${folder}/assets/${version}`, "~/game")
    .replaceAll(env.FLOAT_DATA_DIR, "~/.local/share/float")
    .replaceAll("4977", "4848");

const server = Bun.serve({ port: 0, routes: { "/": filmPage } });
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: [...GPU, ...WINDOW, "--mute-audio", "--hide-scrollbars"],
});
const page = await browser.newPage({ viewport: null });
page.on("pageerror", (error) => console.error(error));
// a recording has no pointer of its own
await page.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    document.documentElement.spellcheck = false;
    const pointer = document.createElement("div");
    pointer.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5H18z" fill="#1d1a22" stroke="#fff" stroke-width="1.6"/></svg>';
    pointer.style.cssText = "position:fixed;top:-2px;left:-4px;z-index:2147483647;pointer-events:none";
    // dialogs are drawn above everything else, so it follows them there
    const place = (x: number, y: number) => {
      const holder = document.querySelector("dialog[open]") ?? document.body;
      if (pointer.parentElement !== holder) holder.append(pointer);
      pointer.style.translate = `${x}px ${y}px`;
    };
    place(720, 500);
    window.addEventListener("pointermove", (event) => place(event.clientX, event.clientY), true);
  });
});

const frames: { file: string; at: number }[] = [];
const writes: Promise<number>[] = [];
const session = await page.context().newCDPSession(page);
session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
  const file = join(scratch, `${String(frames.length).padStart(6, "0")}.jpg`);
  frames.push({ file, at: metadata.timestamp ?? Date.now() / 1000 });
  writes.push(Bun.write(file, Buffer.from(data, "base64")));
  session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});

const cuts: Cut[] = [];
const now = () => Date.now() / 1000;
const wait = (ms: number) => page.waitForTimeout(ms);

let pointer = { x: 720, y: 500 };
async function glide(x: number, y: number, ms = 420): Promise<void> {
  const from = pointer;
  const start = performance.now();
  for (let part = 0; part < 1; ) {
    part = Math.min((performance.now() - start) / ms, 1);
    const eased = part * part * (3 - 2 * part);
    await page.mouse.move(from.x + (x - from.x) * eased, from.y + (y - from.y) * eased);
    await wait(8);
  }
  pointer = { x, y };
}
async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error(`cannot see ${target}`);
  return box;
}
async function within(target: Locator, across: number, down: number): Promise<[number, number]> {
  const box = await boxOf(target);
  return [box.x + box.width * across, box.y + box.height * down];
}
async function press(target: Locator, ms?: number, hold = 90): Promise<void> {
  await glide(...(await within(target, 0.5, 0.5)), ms);
  await page.mouse.down();
  await wait(hold);
  await page.mouse.up();
}
async function drag(points: [number, number][], ms: number): Promise<void> {
  const [first, ...rest] = points;
  if (!first) return;
  await glide(...first);
  await page.mouse.down();
  for (const point of rest) await glide(...point, ms / rest.length);
  await page.mouse.up();
}

async function cut(caption: string, speed: number, action: () => Promise<Cut["typed"]>) {
  const start = now();
  const typed = await action();
  cuts.push({ start, end: now(), speed, caption, ...(typed && { typed }) });
}
// types at the pace of the voice that reads it
async function say(voice: string, text: string): Promise<NonNullable<Cut["typed"]>> {
  const ms = (await lengthOf(`${VOICES}/${voice}.wav`)) * 1000;
  const start = now();
  for (let i = 0; i < text.length; i++) {
    await page.keyboard.type(text[i] as string);
    await wait(Math.max(start * 1000 + (ms * (i + 1)) / text.length - Date.now(), 0));
  }
  return { voice, start, end: now() };
}

const button = (name: string | RegExp, root: Locator = page.locator("body")) =>
  root.getByRole("button", { name, exact: typeof name === "string" });
const list = page.getByRole("navigation", { name: "Items" });
const main = page.getByRole("main");
const stage = page.getByTestId("stage").last();
const track = page.getByTestId("track").last();
const terminal = async () => {
  await page.goto(server.url.href);
  await page.waitForFunction(() => "film" in window);
  await wait(300);
};
const typeCommand = (command: string, ms: number) =>
  page.evaluate(
    ([text, length]) => (window as unknown as { film: Film }).film.type(text as string, length as number),
    [command, ms] as const,
  );
const print = (text: string) =>
  page.evaluate((output) => (window as unknown as { film: Film }).film.print(output), text);
const open = async (name: string) => {
  // its name also says how many comments it has
  await list.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await wait(900);
};
const seek = async (part: number) => page.mouse.click(...(await within(track, part, 0.5)));

await terminal();
await session.send("Page.startScreencast", { format: "jpeg", quality: 95 });
await wait(400);

const submitted = await flo("v1", "submit", "--manifest", "float.json");
const id = /review: (\S+)/.exec(submitted)?.[1] ?? "";
const token = (await Bun.file(join(env.FLOAT_DATA_DIR, "token")).text()).trim();
await cut("an agent submits its work", 1.5, async () => {
  await wait(250);
  await typeCommand("flo submit --manifest float.json", 1100);
  await wait(200);
  await print(submitted.split("#token")[0]?.split("\n\n")[0] ?? "");
  await wait(1100);
});

const review = `http://localhost:4977/r/${id}#token=${token}`;
await page.goto(review);
await page.locator("#loading").waitFor({ state: "detached" });
await wait(800);
const add = async () => {
  await page.keyboard.press("Enter");
  await wait(400);
};

await button("Pause (Space)").click();
await cut("comment on a moment", 1.3, async () => {
  await glide(...(await within(track, 1.45 / 3, 0.5)), 350);
  await page.mouse.down();
  await page.mouse.up();
  await press(button("Comment on this moment (M)"), 450);
  await wait(150);
  const typed = await say("backflip", "Make it jump and do a backflip here");
  await wait(250);
  return typed;
});
await add();
await cut("click the spot you mean", 1.3, async () => {
  await glide(...(await within(stage, 0.52, 0.42)), 500);
  await page.mouse.down();
  await page.mouse.up();
  await wait(250);
  const typed = await say("pink", "This should be pink");
  await wait(250);
  return typed;
});
await add();

await open("Robot");
await button("Pause (Space)").click();
const clip = await page.locator("select[aria-label=Animation]").inputValue();
console.log(`robot clip: ${clip}`);
await seek(0.3);
await page.keyboard.press("b");
await wait(300);
await cut("paint straight on the surface", 1.5, async () => {
  const at = async (points: [number, number][]) => Promise.all(points.map(([x, y]) => within(stage, x, y)));
  await drag(
    await at([
      [0.44, 0.3],
      [0.55, 0.28],
      [0.45, 0.33],
      [0.56, 0.32],
    ]),
    1000,
  );
  await wait(200);
  const typed = await say("shiny", "Too shiny here");
  await wait(200);
  return typed;
});
await add();
await cut("the mark follows along", 1.1, async () => {
  await press(button("Play (Space)"), 350);
  await wait(1500);
});

await open("Crystal");
await wait(400);
await cut("tune shaders and colours", 1.7, async () => {
  await press(button("Use the dark theme"), 400);
  await wait(500);
  const glow = page.getByRole("slider", { name: /^glow/ });
  const box = await boxOf(glow);
  const y = box.y + box.height / 2;
  await drag(
    [
      [box.x + box.width * 0.28, y],
      [box.x + box.width * 0.6, y],
    ],
    500,
  );
  const [core, edge] = [page.getByLabel(/^core/), page.getByLabel(/^edge/)];
  await glide(...(await within(core, 0.5, 0.5)), 250);
  for (let hue = 190; hue <= 320; hue += 6) {
    const color = (light: number) => {
      const part = (n: number) => {
        const k = (n + hue / 30) % 12;
        const value = light - 0.75 * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(value * 255)
          .toString(16)
          .padStart(2, "0");
      };
      return `#${part(0)}${part(8)}${part(4)}`;
    };
    await core.fill(color(0.45));
    await edge.fill(color(0.72));
    await wait(20);
  }
  await wait(700);
});
await button("Use the light theme").click();
// the first draft should still look like itself when it is compared with the second
for (const reset = button(/^Reset /); await reset.count(); ) await reset.first().click();

await open("Burst");
await seek(0.56);
await button(/freeform/).click();
await wait(300);
await cut("draw on it", 1.5, async () => {
  const video = page.locator("video");
  const loop: [number, number][] = [];
  for (let i = 0; i <= 14; i++) {
    const angle = 2.6 + (i / 14) * Math.PI * 1.95;
    loop.push(await within(video, 0.725 + Math.cos(angle) * 0.125, 0.5 + Math.sin(angle) * 0.14));
  }
  await drag(loop, 900);
  await wait(200);
  const typed = await say("clump", "These pieces clump together");
  await wait(200);
  return typed;
});
await add();

await open("Chime");
await cut("comment on a range", 1.3, async () => {
  await drag([await within(track, 0.2, 0.45), await within(track, 0.43, 0.5)], 700);
  await wait(250);
  const typed = await say("harsh", "This last note is harsh");
  await wait(300);
  return typed;
});
await add();

const deny = async (name: string, reason: string) => {
  await list.getByRole("button", { name: `Deny ${name}` }).click();
  await page.keyboard.type(reason);
  await page.keyboard.press("Enter");
  await wait(300);
};
await deny("Crystal", "Good shape, but it needs more life");
await deny("Robot", "");
await deny("Chime", "");
await list.getByRole("button", { name: "Pick Flat" }).click();
await open("Burst");
await cut("send it all at once", 1.4, async () => {
  await press(main.getByRole("button", { name: "Approve Burst" }), 400, 160);
  await wait(300);
  await press(button("Submit review"), 550, 160);
  await wait(550);
  await press(button("Submit", page.getByRole("dialog")), 450);
  await wait(60);
});
await page.getByText("The next round will appear here").waitFor();

await terminal();
const feedback = await flo("v1", "wait", id);
await cut("the agent gets your notes", 1.3, async () => {
  await wait(150);
  await typeCommand(`flo wait ${id}`, 550);
  await wait(100);
  await print(feedback);
  await wait(1900);
});

await flo("v2", "submit", "--manifest", "float.json", "--review", id);
await page.goto(review);
await page.locator("#loading").waitFor({ state: "detached" });
await wait(500);
for (const name of ["Robot", "Burst", "Chime", "Flat"]) {
  const approve = list.getByRole("button", { name: `Approve ${name}`, exact: true });
  if (await approve.count()) await approve.click();
}
await open("Crystal");
// it would cover the crystal once there are two side by side
await page.getByText("Adjust", { exact: true }).click();
await button("Pause (Space)").click();
await seek(0.2);
await cut("compare both versions", 1, async () => {
  await press(button(/^Compare with round 1/), 350);
  await wait(300);
  await press(button("Play (Space)").last(), 350);
  await wait(1900);
});
await page.keyboard.press("c");
await wait(900);
await cut("approve and finish", 1.2, async () => {
  await press(main.getByRole("button", { name: "Approve Crystal" }), 400, 180);
  await wait(450);
  await press(button("Submit review"), 500, 160);
  await wait(400);
  await press(button("Submit", page.getByRole("dialog")), 350);
});
await cut("", 0.85, async () => {
  await wait(2900);
});

await session.send("Page.stopScreencast");
await Promise.all(writes);
await browser.close();
await server.stop(true);
await flo("v1", "stop");

const first = frames[0]?.at ?? 0;
const rows = frames.map(({ file, at }, i) => {
  const next = frames[i + 1]?.at ?? at + 0.1;
  return `file '${file}'\nduration ${Math.max(next - at, 0.001).toFixed(4)}`;
});
await Bun.write(join(scratch, "frames.txt"), rows.join("\n"));
await $`ffmpeg -v error -y -f concat -safe 0 -i ${join(scratch, "frames.txt")} -vf ${"fps=60,crop=1920:1080:0:0,format=yuv420p"} -c:v libx264 -preset medium -crf 14 ${folder}/take.mp4`;
for (const one of [...cuts, ...cuts.flatMap(({ typed }) => typed ?? [])]) {
  one.start -= first;
  one.end -= first;
}
await Bun.write(`${folder}/cuts.json`, JSON.stringify(cuts, null, 2));
await rm(scratch, { recursive: true });
console.log(
  `${frames.length} frames over ${((frames.at(-1)?.at ?? 0) - first).toFixed(1)}s, ${cuts.length} cuts`,
);
