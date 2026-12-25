// renders the clay logo and favicon: bun site/scripts/logo.ts
import { $ } from "bun";
import { chromium } from "playwright-core";
import page from "./logo.html";

const server = Bun.serve({ port: 0, routes: { "/": page } });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--use-angle=gl", "--ignore-gpu-blocklist", "--enable-gpu"],
});
const tab = await browser.newPage();
await tab.goto(server.url.href);
await tab.waitForFunction(() => "icon" in window);
const { logo, icon } = await tab.evaluate(() => {
  const { logo, icon } = window as unknown as { logo: string; icon: string };
  return { logo, icon };
});
await browser.close();
await server.stop(true);

// drawn much larger than needed and scaled down, for smooth edges
const out = `${import.meta.dir}/../public`;
await $`magick - -trim +repage -resize 1200x ${out}/logo.png < ${Buffer.from(logo, "base64")}`;
await $`magick - -trim +repage -resize 244x244 -background none -gravity center -extent 256x256 ${out}/favicon.png < ${Buffer.from(icon, "base64")}`;
