// Renders the link-preview card from docs/brand/dualscreen-space-card.svg.
//   client/public/social/dualscreen-space-card.png  1200×630, used by og:image and twitter:image
// Usage: node scripts/render-social.mjs  (needs Playwright Chromium and ImageMagick `magick`)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = new URL("..", import.meta.url).pathname;
const source = readFileSync(join(root, "docs/brand/dualscreen-space-card.svg"), "utf8");
const out = join(root, "client/public/social/dualscreen-space-card.png");

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(`<style>html,body{margin:0}svg{display:block}</style>${source}`);
  await page.locator("svg").screenshot({ path: out });
} finally {
  await browser.close();
}
// A few flat colours plus antialiasing fit a small palette.
execFileSync("magick", [out, "-colors", "32", "-strip", "-define", "png:compression-level=9", `PNG8:${out}`]);
