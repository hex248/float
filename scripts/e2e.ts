// drives the compiled binary and a real browser through a whole review
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { reviewModels, reviewShaders, uncover } from "./e2e-models.ts";
import { reviewTimeline } from "./e2e-timeline.ts";

const flo = resolve("dist/flo");
const shots = process.env.FLOAT_SHOTS;
const dir = await mkdtemp(join(tmpdir(), "float-e2e-"));
const env = { ...process.env, FLOAT_DATA_DIR: join(dir, "data"), FLOAT_PORT: "0" };

async function run(...args: string[]) {
  const child = Bun.spawn([flo, ...args], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

const build = Bun.spawnSync(["bun", "run", "build"], { stdout: "inherit", stderr: "inherit" });
assert.equal(build.exitCode, 0);

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  const shot = async (name: string) => {
    if (!shots) return;
    // lets colour transitions finish
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(shots, `${name}.png`) });
  };

  const drawing = (color: string) =>
    `<body style="margin:0;background:${color}"><div style="margin:100px;width:200px;height:200px;border-radius:50%;background:white"></div>`;
  await page.setViewportSize({ width: 800, height: 600 });
  for (const [name, color] of Object.entries({ wave: "#1d4ed8", ember: "#c2410c", moss: "#3f6212" })) {
    await page.setContent(drawing(color));
    await page.screenshot({ path: join(dir, `${name}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const writeManifest = (title: string, replies: object[] = []) =>
    writeFile(join(dir, "float.json"), JSON.stringify({ title, groups, replies }));
  const groups = [
    {
      id: "marks",
      title: "Marks",
      items: [
        { id: "wave", title: "Wave", file: "wave.png" },
        { id: "ember", title: "Ember", file: "ember.png" },
      ],
    },
    { id: "extras", title: "Extras", items: [{ id: "moss", title: "Moss", file: "moss.png" }] },
    {
      id: "palette",
      title: "Palette",
      mode: "pick-one",
      items: [
        { id: "cool", title: "Cool", file: "wave.png" },
        { id: "warm", title: "Warm", file: "ember.png" },
      ],
    },
  ];
  await writeManifest("Logo, first draft");

  const submitted = await run("submit", "--manifest", "float.json");
  assert.equal(submitted.code, 0, submitted.stderr);
  const id = /review: (\S+)/.exec(submitted.stdout)?.[1] ?? "";
  const url = /url: (\S+)/.exec(submitted.stdout)?.[1] ?? "";
  assert.equal((await run("wait", id, "--timeout", "0")).code, 2);
  const waiting = run("wait", id);

  await page.goto(url);
  await uncover(page);
  await page.getByText("800 x 600").waitFor();
  const stage = page.getByTestId("stage");
  const image = await stage.locator("img").boundingBox();
  assert(image);
  const scale = image.width / 800;
  const at = (x: number, y: number) => [image.x + x * scale, image.y + y * scale] as const;
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  const add = page.getByRole("button", { name: "Add comment" });

  // a point, with an attached image
  await page.mouse.click(...at(200.5, 150.5));
  await comment.fill("Soften this edge");
  await page.locator("input[type=file]").setInputFiles(join(dir, "moss.png"));
  await page.getByRole("img", { name: "Attachment" }).waitFor();
  await add.click();

  await page.getByRole("button", { name: /rectangle/ }).click();
  await page.mouse.move(...at(100.5, 100.5));
  await page.mouse.down();
  await page.mouse.move(...at(299.5, 299.5), { steps: 5 });
  await page.mouse.up();
  // enter adds the comment, and shift and enter starts a new line
  await comment.fill("Too large");
  await comment.press("Shift+Enter");
  await comment.pressSequentially("by half");
  await comment.press("Enter");
  await page.getByText("by half").waitFor();
  assert.equal(await comment.inputValue(), "");
  await shot("marks");

  await page.getByRole("button", { name: /freeform/ }).click();
  await page.mouse.move(...at(400, 400));
  await page.mouse.down();
  for (const [x, y] of [
    [500, 380],
    [560, 460],
    [480, 540],
    [400, 480],
  ] as const) {
    await page.mouse.move(...at(x, y), { steps: 4 });
  }
  await page.mouse.up();
  await comment.fill("Empty here");
  await add.click();

  await page.getByText("Everything", { exact: true }).last().click();
  await comment.fill("Nice direction");
  await add.click();

  // approving a group and then denying one item in it
  await page.getByRole("button", { name: "Approve group Marks" }).click();
  const list = page.getByRole("navigation", { name: "Items" });
  const viewer = page.getByRole("main");
  await list.getByRole("button", { name: "Deny Wave" }).click();
  await page.getByRole("textbox", { name: /What needs to change/ }).fill("Edges are harsh");
  await shot("deny");
  await page.keyboard.press("Enter");
  await page.getByText("1 approved, 1 denied").first().waitFor();
  // the list and the viewer show the same verdict
  assert.equal(await viewer.getByRole("button", { name: "Deny Wave" }).getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByRole("button", { name: "Approve group Marks" }).count(), 0);

  // picking an alternative moves the pick
  await list.getByRole("button", { name: "Pick Cool" }).click();
  await list.getByRole("button", { name: "Pick Warm" }).click();
  const pressed = (name: string) => list.getByRole("button", { name }).getAttribute("aria-pressed");
  assert.deepEqual([await pressed("Pick Cool"), await pressed("Pick Warm")], ["false", "true"]);

  // drafts survive a reload
  await page.waitForTimeout(600);
  await page.reload();
  await uncover(page);
  await page.getByText("800 x 600").waitFor();
  await page.getByText("Soften this edge").waitFor();
  await shot("review");

  await page.getByRole("button", { name: "Submit review" }).click();
  await shot("submit");

  // undecided items are named, and lead back to the item
  const dialog = page.getByRole("dialog");
  await dialog.getByText("1 thing is undecided").waitFor();
  await dialog.getByRole("button", { name: "Moss" }).click();
  assert.equal(
    await list.getByRole("button", { name: "Moss", exact: true }).getAttribute("aria-current"),
    "true",
  );
  await page.getByRole("button", { name: "Submit review" }).click();
  await dialog.getByRole("button", { name: "Keep reviewing" }).click();
  await list.getByRole("button", { name: "Deny Moss" }).click();
  await dialog.getByRole("button", { name: "Deny" }).click();
  await page.getByRole("button", { name: "Submit review" }).click();
  await dialog.getByText("Denied without a reason").waitFor();
  await shot("unexplained");
  await dialog.getByRole("button", { name: "Submit anyway" }).click();
  await page.getByText("The next round will appear here").waitFor();

  const { stdout: text, code } = await waiting;
  assert.equal(code, 0);
  if (shots) await writeFile(join(shots, "feedback.md"), text);
  assert.match(text, /c1 \[point at pixel \(200, 150\) of 800x600\]: Soften this edge/);
  assert.match(text, /c2 \[rect \(100, 100\) to \(300, 300\) of 800x600\]: Too large\n {2}by half/);
  assert.match(text, /c3 \[lasso, bounds \(400, \d+\) to \(5\d\d, 5\d\d\) of 800x600\]: Empty here/);
  assert.match(text, /- c4: Nice direction/);
  assert.match(text, /### Item wave: Wave\n\nSource: .*wave\.png\nVerdict: denied\nMessage: Edges are harsh/);
  assert.match(text, /### Item ember: Ember\n\nSource: .*\nVerdict: approved/);
  assert.match(text, /### Item moss: Moss\n\nSource: .*\nVerdict: denied\n/);
  assert.match(text, /## Group palette: Palette\n\nVerdict: picked warm/);
  assert.match(text, /### Item cool: Cool\n\nSource: .*\nVerdict: not picked/);
  const paths = [...text.matchAll(/(?:marked view|attachment): (.+)/g)].map((match) => match[1] ?? "");
  assert.equal(paths.length, 4);
  for (const [index, path] of paths.entries()) {
    const bytes = await readFile(path);
    if (shots) await writeFile(join(shots, `path-${index}.png`), bytes);
  }

  // the open page moves on to the next round by itself
  const drawer = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await drawer.setContent(drawing("#0e7490"));
  await drawer.screenshot({ path: join(dir, "wave.png") });
  await drawer.close();
  await writeManifest("Logo, second draft", [
    { comment: "c1", status: "fixed", note: "Blurred it slightly" },
    { comment: "c2", status: "declined", note: "It would not match the grid" },
  ]);
  const second = await run("submit", "--manifest", "float.json", "--review", id);
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stdout, /comments without a reply: c3, c4/);
  await page.getByText("Logo, second draft").waitFor();

  // the unchanged approved item is tucked away, and the changed one needs a new verdict
  await list.getByRole("button", { name: "1 approved earlier" }).waitFor();
  assert.equal(await list.getByRole("button", { name: "Approve Ember" }).count(), 0);
  assert.equal(
    await list.getByRole("button", { name: "Approve Wave" }).getAttribute("aria-pressed"),
    "false",
  );

  // replies sit beside the old comments, which open the comparison
  const past = page.getByRole("region", { name: "Comments from round 1" });
  await past.getByText("Fixed: Blurred it slightly").waitFor();
  await past.getByText("Not changed: It would not match the grid").waitFor();
  await past.getByRole("button", { name: /^c2/ }).click();
  const before = page.getByTestId("stage-read-only").locator("img");
  const after = page.getByTestId("stage").locator("img");
  await before.waitFor();
  await page
    .getByText(/800 x 600, \d+%/)
    .nth(1)
    .waitFor();

  // zooming one side moves the other
  const box = await after.boundingBox();
  assert(box);
  await page.mouse.move(box.x + box.width / 4, box.y + box.height / 4);
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(200);
  const [left, right] = [await before.boundingBox(), await after.boundingBox()];
  assert(left && right && right.width > box.width * 1.5);
  assert(Math.abs(left.width - right.width) < 1 && Math.abs(left.y - right.y) < 1);
  await shot("compare");
  await page.keyboard.press("0");
  await shot("compare-fitted");
  await page.keyboard.press("c");
  await before.waitFor({ state: "detached" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("800 x 600, 38%").waitFor();
  await shot("narrow");
  await page.setViewportSize({ width: 1440, height: 900 });

  await reviewModels({ dir, shots, page, run, shot });
  await reviewShaders({ dir, shots, page, run, shot });
  await reviewTimeline({ dir, shots, page, run, shot });

  // when reachable from elsewhere, only the full link works
  const remote = await run("submit", "wave.png", "--host", "0.0.0.0");
  const remoteUrl = /url: (\S+)/.exec(remote.stdout)?.[1] ?? "";
  assert.match(remoteUrl, /#token=[0-9a-f]{64}$/);
  assert.deepEqual(problems, []);
  await page.goto(remoteUrl.split("#")[0] ?? "");
  await page.getByText("Open the full link that flo printed").waitFor();
  await page.goto("about:blank");
  await page.goto(remoteUrl);
  await uncover(page);
  await page.getByText("800 x 600").waitFor();
  assert(!page.url().includes("token"));

  await page.goto(new URL("/", remoteUrl).href);
  await page.getByText("Logo, first draft").waitFor();
  await shot("list");
  console.log("e2e passed");
} finally {
  await browser.close();
  await run("stop");
  await rm(dir, { recursive: true });
}
