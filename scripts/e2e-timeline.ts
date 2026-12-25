// reviews things that play. every frame has its own shade of grey, so pictures of them can be checked exactly
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Context, uncover, writeBox } from "./e2e-models.ts";

const shadeOf = (frame: number) => 40 + frame * 6;

function makeMedia(dir: string): void {
  const shades = "color=black:size=320x180:rate=10:duration=3,format=yuv444p,geq=lum='40+N*6':cb=128:cr=128";
  const picture = ["-f", "lavfi", "-i", shades];
  const beeps = ["-f", "lavfi", "-i", "sine=frequency=300:duration=3,volume='mod(t,1)':eval=frame"];
  const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"];
  for (const args of [
    [...beeps, "beeps.wav"],
    [...picture, ...beeps, ...h264, "clip.mp4"],
    [...picture, "-vf", "split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none", "loop.gif"],
  ]) {
    const { exitCode, stderr } = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...args], { cwd: dir });
    assert.equal(exitCode, 0, stderr.toString());
  }
}

// the shade in a corner, away from any mark
function shadeIn(path: string): number {
  const args = ["-v", "error", "-i", path, "-vf", "crop=1:1:3:3,format=rgb24", "-f", "rawvideo", "-"];
  return Bun.spawnSync(["ffmpeg", ...args]).stdout[0] ?? Number.NaN;
}

export async function reviewTimeline({ dir, shots, page, run, shot }: Context): Promise<void> {
  makeMedia(dir);
  await writeBox(dir, "sliding", true);
  const items = [
    { id: "beeps", title: "Beeps", file: "beeps.wav" },
    { id: "clip", title: "Clip", file: "clip.mp4" },
    { id: "loop", title: "Spinner", file: "loop.gif" },
    { id: "sliding", title: "Sliding", file: "sliding.gltf" },
  ];
  const writeManifest = (title: string) =>
    writeFile(
      join(dir, "timeline.json"),
      JSON.stringify({ title, groups: [{ id: "all", title: "All", items }] }),
    );
  await writeManifest("Moving, first draft");
  const submitted = await run("submit", "--manifest", "timeline.json");
  assert.equal(submitted.code, 0, submitted.stderr);
  const id = /review: (\S+)/.exec(submitted.stdout)?.[1] ?? "";
  await page.goto(/url: (\S+)/.exec(submitted.stdout)?.[1] ?? "");
  await uncover(page);

  const list = page.getByRole("navigation", { name: "Items" });
  const open = (title: string) => list.getByRole("button", { name: title, exact: true }).click();
  const stage = page.getByTestId("stage");
  const track = page.getByTestId("track");
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  const addComment = async (text: string) => {
    await comment.fill(text);
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByText(text).first().waitFor();
  };
  const along = async (part: number) => {
    const box = await track.boundingBox();
    assert(box);
    return [box.x + box.width * part, box.y + box.height / 2] as const;
  };
  const drag = async (from: number, to: number) => {
    await page.mouse.move(...(await along(from)));
    await page.mouse.down();
    await page.mouse.move(...(await along(to)), { steps: 6 });
    await page.mouse.up();
  };
  const play = page.getByRole("button", { name: "Play (Space)" });
  const pause = page.getByRole("button", { name: "Pause (Space)" });
  const markCenter = async () => {
    const box = await stage.boundingBox();
    assert(box);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };

  // sound waits to be played, and the chosen range is what plays
  await track.locator("canvas").waitFor();
  await play.waitFor();
  await drag(1 / 3, 2 / 3);
  await shot("audio-range");
  await page.getByRole("button", { name: "Loop" }).click();
  await page.getByText("0:01.00 / 0:03.00").waitFor();
  await play.click();
  await pause.waitFor();
  await page.waitForTimeout(2300);
  const position = await page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime);
  assert(position >= 0.95 && position <= 2.1, `the range did not loop: ${position}`);
  await page.getByRole("button", { name: /^Pause/ }).click();
  await addComment("Harsh here");
  // even a very short range repeats from its start and never plays past its end
  await drag(0.5, 0.55);
  await play.click();
  const { most: furthest, restarts } = await page
    .locator("audio")
    .evaluate(async (audio: HTMLAudioElement) => {
      let most = 0;
      let previous = 0;
      const restarts: number[] = [];
      const until = performance.now() + 1200;
      while (performance.now() < until) {
        const time = audio.currentTime;
        if (time < previous) restarts.push(time);
        previous = time;
        most = Math.max(most, time);
        await new Promise(requestAnimationFrame);
      }
      return { most, restarts };
    });
  assert(furthest > 1.55 && furthest < 1.72, `a short range played until ${furthest}`);
  assert(restarts.length > 2, `a short range repeated ${restarts.length} times`);
  assert(Math.max(...restarts) < 1.55, `a short range repeated from ${restarts}`);
  await pause.click();
  await page.getByRole("button", { name: "Remove the mark" }).click();
  // a click on the playhead leaves it where it is, so it is moved away first
  await page.mouse.click(...(await along(0.9)));
  await page.mouse.click(...(await along(0.5)));
  await page.getByText("0:01.50 / 0:03.00").waitFor();
  await page.getByRole("button", { name: "Comment on this moment (M)" }).click();
  await addComment("Click");

  await open("Clip");
  await page.getByText("320 x 180").waitFor();
  await page.mouse.click(...(await along(0.505)));
  await page.getByText(/frame 15 /).waitFor();
  await page.getByRole("button", { name: "Forward one frame (.)" }).click();
  await page.getByText(/frame 16 /).waitFor();
  await page.waitForTimeout(200);
  await markCenter();
  await shot("video-marked");
  await addComment("Wrong shade");
  // marks only show on the frames they belong to
  const pin = stage.getByRole("button", { name: "Comment c3", exact: true });
  await pin.waitFor();
  await page.getByRole("button", { name: "Back one frame (,)" }).click();
  await pin.waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^c3/ }).click();
  await pin.waitFor();
  // marking while it plays stops it on the frame that was marked
  await play.click();
  await page.waitForTimeout(500);
  await markCenter();
  await play.waitFor();
  await addComment("Caught in motion");
  await drag(0.1, 0.4);
  await addComment("Too slow");

  await open("Spinner");
  await page.getByText("320 x 180").waitFor();
  await pause.waitFor();
  await page.waitForTimeout(400);
  await markCenter();
  await play.waitFor();
  await addComment("On the loop");
  await shot("gif-marked");

  await open("Sliding");
  await page.locator('[data-testid=stage][data-status="ready"]').waitFor();
  await pause.click();
  await page.mouse.click(...(await along(0.25)));
  await page.getByText("0:00.50 / 0:02.00").waitFor();
  await page.waitForTimeout(100);
  const area = await stage.boundingBox();
  assert(area);
  await page.keyboard.press("b");
  await page.mouse.move(area.x + area.width / 2 - 60, area.y + area.height / 2 + 10);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width / 2 - 20, area.y + area.height / 2 + 10, { steps: 8 });
  await page.mouse.up();
  await addComment("Slides too far");
  await shot("animation-marked");
  const modelPin = stage.getByRole("button", { name: "Comment c7", exact: true });
  const before = await modelPin.boundingBox();
  await page.mouse.click(...(await along(0.9)));
  await page.waitForTimeout(200);
  const after = await modelPin.boundingBox();
  assert(before && after && after.x > before.x + 60, JSON.stringify([before, after]));
  await shot("animation-moved");
  await page.getByLabel("Animation").selectOption("Rest pose");
  await track.waitFor({ state: "detached" });

  await page.getByRole("button", { name: "Submit review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit anyway" }).click();
  await page.getByText("The next round will appear here").waitFor();
  const { stdout: text } = await run("wait", id);
  if (shots) await writeFile(join(shots, "timeline-feedback.md"), text);

  const near = (pattern: RegExp, expected: number[], tolerance = 0.02) => {
    const found = pattern.exec(text)?.slice(1).map(Number) ?? [];
    assert.equal(found.length, expected.length, text);
    assert(
      found.every((value, index) => Math.abs(value - (expected[index] ?? 0)) <= tolerance),
      `${pattern}: ${found}`,
    );
  };
  near(/c1 \[from ([\d.]+)s to ([\d.]+)s\]: Harsh here/, [1, 2]);
  near(/c2 \[at ([\d.]+)s\]: Click/, [1.5]);
  assert.match(text, /c3 \[point at pixel \(\d+, \d+\) of 320x180, at 1\.6s \(frame 16\)\]: Wrong shade/);
  assert.match(text, /c5 \[from 0\.3s \(frame 3\) to 1\.2s \(frame 12\)\]: Too slow/);
  near(/c7 \[surface area \(brush\) .+, at ([\d.]+)s in clip "Slide"\]/, [0.5]);

  // each picture shows the frame that its comment names
  for (const label of ["c3", "c4", "c6"]) {
    const [, frame = "", path = ""] =
      new RegExp(String.raw`${label} \[.+\(frame (\d+)\)\]: .+\n\s+- marked view: (.+)`).exec(text) ?? [];
    // video leaves out the lowest and highest shades, so the others are spread over what remains
    const shade = (shadeIn(path) * 219) / 255 + 16;
    assert(Math.abs(shade - shadeOf(Number(frame))) < 3, `${label} is not frame ${frame}: ${shade}`);
    if (shots) await writeFile(join(shots, `timeline-${label}.png`), await readFile(path));
  }

  // where it was seen is as far along as the animation was
  const numbers = (pattern: RegExp) => pattern.exec(text)?.[1]?.split(", ").map(Number) ?? [];
  const rest = numbers(/around \((.+?)\)/);
  const seen = numbers(/seen at \((.+?)\), moved/);
  assert(Math.abs((seen[0] ?? 0) - (rest[0] ?? 0) - 0.5) < 0.02, text);

  // both rounds play together when compared
  await writeManifest("Moving, second draft");
  const second = await run("submit", "--manifest", "timeline.json", "--review", id);
  assert.equal(second.code, 0, second.stderr);
  await page.getByText("Moving, second draft").waitFor();
  await open("Clip");
  await page.keyboard.press("c");
  await page.getByText("320 x 180").nth(1).waitFor();
  await play.last().click();
  await page.waitForTimeout(1200);
  const times = await page
    .locator("video")
    .evaluateAll((videos: HTMLVideoElement[]) =>
      videos.map(({ currentTime, muted }) => ({ currentTime, muted })),
    );
  const [left, right] = times;
  assert(left && right && left.currentTime > 0.5);
  assert(Math.abs(left.currentTime - right.currentTime) < 0.08, JSON.stringify(times));
  assert(left.muted && !right.muted);
  await shot("video-compare");
}
