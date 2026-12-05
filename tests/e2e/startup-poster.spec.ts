import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const manifest = JSON.parse(readFileSync(new URL("../../client/src/hardware/consolePosters.json", import.meta.url), "utf8")) as {
  suffix: string;
  width: number;
  height: number;
  insets: { top: number; bottom: number };
}[];
const stock = manifest.find(poster => poster.width === 1100 && poster.height === 760 && !poster.suffix);
if (!stock) throw new Error("The desktop DS Lite stock poster is missing");
const { width, height } = stock;

test.use({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: "light", serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({
    version: 5, state: { hardware: { model: "lite" } },
  })));
});

test("the named console landmark follows a 3D renderer fallback", async ({ page }) => {
  let failStage!: () => void;
  const blocked = new Promise<void>((resolve) => { failStage = resolve; });
  await page.route("**/assets/Stage-*.js", async (route) => {
    await blocked;
    await route.abort();
  });
  const main = page.getByRole("main");
  try {
    await page.goto("/?s=FLATMAIN", { waitUntil: "domcontentloaded" });
    await expect(main).toHaveCount(1);
    await expect(main).toHaveAccessibleName("3D console");
  } finally {
    failStage();
  }
  await expect(main).toHaveCount(1);
  await expect(main).toHaveAccessibleName("Flat console");
  await expect(main.getByTestId("flat-bottom")).toBeVisible();
});

test("reuses a saved JPEG for the same layout without encoding it again", async ({ page: firstPage, context }) => {
  // Two cold WebGL contexts can take tens of seconds in the SwiftShader project.
  test.setTimeout(120_000);
  // The stock artwork matches measured HUD edges exactly. OS fonts can wrap
  // and size the chips differently, so match the artboard independently of
  // the test machine's installed fonts.
  await context.route("**/assets/index-*.css", async (route) => {
    const stylesheet = await route.fetch();
    await route.fulfill({
      status: stylesheet.status(),
      contentType: "text/css",
      body: await stylesheet.text() + `
        .hud { top: 0; height: ${stock.insets.top - 10}px; }
        .session { top: 0; height: 24px; }
        .disclaimer { bottom: 0; height: ${stock.insets.bottom - 8}px; }
      `,
    });
  });
  await context.addInitScript(() => {
    // Matched JPEGs are captured from the High scene.
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "high" }));
    const originalDataUrl = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      // Exercise the same fallback even on engines that support WebP encoding.
      if (args[0] === "image/webp" && this.width === 1 && this.height === 1) return originalDataUrl.call(this, "image/png");
      return originalDataUrl.apply(this, args);
    };
    const captureTypes: (string | undefined)[] = [];
    const posterReads: string[] = [];
    Object.assign(window, { captureTypes, posterReads });
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      if (name === "dualscreen-console-poster") posterReads.push(name);
      return open(name, version);
    };
    const originalToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      captureTypes.push(args[1]);
      return originalToBlob.apply(this, args);
    };
  });
  let page = firstPage;
  const captureTypes = () => page.evaluate(() => (window as Window & { captureTypes?: string[] }).captureTypes);
  let releaseStage: () => void;
  let stage = new Promise<void>((resolve) => { releaseStage = resolve; });
  let heldRequests = 0;
  await context.route("**/assets/Stage-*.js", async (route) => {
    heldRequests++;
    await stage;
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "cache-control": "no-store" } });
  });
  let poster = page.locator(".scene-poster");
  await page.goto("/?s=POSTER01", { waitUntil: "domcontentloaded" });
  await expect(poster).toHaveAttribute("src", "/console-posters/lite-1100x760.webp");
  releaseStage!();
  await expect(page.locator(".startup-scene.live")).toBeVisible({ timeout: 55_000 });
  await expect(poster).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("dualscreen-console-poster", 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise<{ type: string; jpeg: boolean } | undefined>((resolve, reject) => {
        const read = db.transaction("poster").objectStore("poster").get("last-dark-frame");
        read.onsuccess = () => {
          const entry = read.result as { bytes: ArrayBuffer; type: string } | undefined;
          if (!entry) return resolve(undefined);
          const [first, second] = new Uint8Array(entry.bytes, 0, 2);
          resolve({ type: entry.type, jpeg: first === 0xff && second === 0xd8 });
        };
        read.onerror = () => reject(read.error);
      });
    } finally {
      db.close();
    }
  })).toEqual({ type: "image/jpeg", jpeg: true });
  expect(await captureTypes()).toEqual(["image/jpeg"]);
  const coldRequests = heldRequests;
  // Give the returning document a fresh module map while keeping its IndexedDB.
  await page.close();
  page = await context.newPage();
  poster = page.locator(".scene-poster");
  stage = new Promise<void>((resolve) => { releaseStage = resolve; });
  await page.goto("/?s=POSTER01", { waitUntil: "domcontentloaded" });
  await expect.poll(() => heldRequests).toBeGreaterThan(coldRequests);
  expect(await page.evaluate(() => !!navigator.serviceWorker?.controller)).toBe(false);
  await expect(poster).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => poster.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(width);
  // Wait for the actual layout in each direction before inspecting its poster.
  const resize = async (next: number) => {
    await page.setViewportSize({ width: next, height });
    await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        resolve([innerWidth, document.querySelector(".startup-scene")?.getBoundingClientRect().width]);
      }));
    }))).toEqual([next, next]);
  };
  await resize(width + 1);
  await expect(poster).toHaveCount(0);
  await expect(page.locator(".startup-scene.live")).toHaveCount(0);
  await resize(width);
  await expect(page.locator(".startup-scene.live")).toHaveCount(0);
  await expect(poster).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => poster.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(width);
  expect(await page.evaluate(() => (window as Window & { posterReads?: string[] }).posterReads)).toHaveLength(1);
  releaseStage!();
  await expect(page.locator(".startup-scene.live")).toBeVisible({ timeout: 55_000 });
  expect(await captureTypes()).toEqual([]);
});

for (const fontDrift of [0, 2]) {
  test(`a compact screen crops the stock frame with ${fontDrift}px of HUD font drift`, async ({ page, browserName }) => {
    const suffix = browserName === "webkit" ? "-wk" : "";
    const layouts = manifest.filter(poster => poster.width === 860 && poster.height === 600);
    const compact = layouts.find(poster => poster.suffix === suffix) ?? layouts[0];
    const file = `lite-860x600${compact.suffix}.webp`;
    await page.setViewportSize({ width: 800, height: 600 });
    // Vary the measured edges independently of the fonts installed on the runner.
    await page.route("**/assets/index-*.css", async (route) => {
      const css = await route.fetch();
      await route.fulfill({ contentType: "text/css", body: await css.text() + `
        .hud { top: 0; height: ${compact.insets.top - 10 - fontDrift}px; }
      ` });
    });
    await page.route("**/assets/Stage-*.js", () => {});
    await page.goto("/?s=CROPPED", { waitUntil: "domcontentloaded" });
    const image = page.locator(".scene-poster");
    await expect(image).toHaveAttribute("src", `/console-posters/${file}`);
    await expect.poll(() => image.evaluate((img: HTMLImageElement) =>
      [img.naturalWidth, img.clientWidth, getComputedStyle(img).objectFit])).toEqual([860, 800, "cover"]);
    await page.setViewportSize({ width: 802, height: 600 });
    await expect(image).toHaveAttribute("src", `/console-posters/${file}`);
    await page.setViewportSize({ width: 803, height: 600 });
    await expect(image).toHaveCount(0);
  });
}
