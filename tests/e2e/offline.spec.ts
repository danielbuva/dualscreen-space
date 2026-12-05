import { expect, test, type Page } from "./test";
import { readFile } from "node:fs/promises";
import { openConsoleMenu, useLowGraphics, revealSessionCode } from "./helpers";
import { stagedRelease } from "./offline-release";
const dist = new URL("../../client/dist/", import.meta.url);

async function cachedAssets(page: Page) {
  return page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith("dualscreen:offline:"));
    const entries = await Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)));
    return entries.flat();
  });
}

async function seedView(page: Page, view: "3d" | "flat") {
  await page.addInitScript((view) => {
    if (!localStorage.getItem("dualscreen:v1")) localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view }, version: 4 }));
  }, view);
}

async function ready(page: Page) {
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active))).toBe(true);
}

test("flat view opens offline without warming 3D or game files", async ({ context, page, request }) => {
  const manifest = await request.get("/app.webmanifest");
  expect(manifest.headers()["content-type"]).toBe("application/manifest+json");
  expect(await manifest.json()).toMatchObject({ start_url: "./", display: "standalone", icons: [{ sizes: "192x192" }, { sizes: "512x512" }] });
  expect((await request.get("/assets/removed-release.js")).status()).toBe(404);
  expect((await request.get("/service-worker.js")).headers()["cache-control"]).toBe("no-cache");

  await seedView(page, "flat");
  await page.goto("/?s=OFFLINE");
  await ready(page);
  const assets = await cachedAssets(page);
  expect(assets).toContain("/index.html");
  expect(assets.every((name) => !/Stage-|three\.|\.worker-|\.meshbin|\.wasm|\/cores\//.test(name))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".flat-screen")).toHaveCount(2);
  await expect(await revealSessionCode(page)).toHaveText("OFFLINE");
  await openConsoleMenu(page);
  await page.getByTestId("power-on").press("Enter");
  await openConsoleMenu(page);
  const setup = page.getByRole("button", { name: "Console setup", exact: true });
  await setup.press("Enter");
  await expect(page.getByRole("dialog", { name: "Console setup" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(setup).toBeFocused();
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await expect(page.getByRole("dialog", { name: "Your game cards" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import game…" })).toBeVisible();
});

test("warms the first and newly displayed 3D models for a disconnected reload", async ({ context, page }) => {
  // Chromium's software renderer compiles shaders again after the reload.
  test.setTimeout(100_000);
  await seedView(page, "3d");
  // This fixture checks the final asset group across model changes.
  await page.addInitScript(() => localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "high" })));
  await page.goto("/");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
  await expect.poll(async () => (await cachedAssets(page)).some((name) => /\/console-lite-\w+\.meshbin$/.test(name)), { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => (await cachedAssets(page)).some((name) => /\/Stage-[\w-]+\.js$/.test(name))).toBe(true);
  const assets = await cachedAssets(page);
  expect(assets.filter((name) => name.endsWith(".meshbin"))).toEqual([expect.stringMatching(/\/console-lite-\w+\.meshbin$/)]);
  expect(assets.some((name) => name.includes("/cores/"))).toBe(false);

  // The first document has no controller yet. Its worker can cache the mesh
  // separately, so wait for the complete released scene, including its modules.
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  await openConsoleMenu(page);
  await page.getByTestId("console-model-phat").click();
  const script = await readFile(new URL("service-worker.js", dist), "utf8");
  const data = script.match(/^const RELEASE = (.*);$/m)?.[1];
  if (!data) throw new Error("Missing offline release data");
  const scene = JSON.parse(data).scenes.phat as { shared: string[]; final: string };
  const selected = [...scene.shared, scene.final].map((path) => `/${path}`);
  const meshbin = selected.find((name) => /\/console-phat-\w+\.meshbin$/.test(name));
  if (!meshbin) throw new Error("Missing Original DS geometry in the offline release");
  await expect.poll(async () => {
    const cached = new Set(await cachedAssets(page));
    return selected.filter((asset) => !cached.has(asset));
  }, { timeout: 40_000 }).toEqual([]);

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
  await openConsoleMenu(page);
  await expect(page.getByTestId("console-model-phat")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(async (path) => (await (await fetch(path)).arrayBuffer()).byteLength, meshbin)).toBeGreaterThan(0);
});

test("a staged release keeps old tabs on their own shell and assets", async ({ browser }) => {
  const release = await stagedRelease(dist);
  const { entryA, entryB, url } = release;
  release.releaseStage();
  const context = await browser.newContext();
  try {
    const old = await context.newPage();
    await seedView(old, "flat");
    await old.goto(url);
    await ready(old);
    await old.reload();
    await expect.poll(() => old.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    release.publish();
    await old.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
    await expect(old.getByRole("status")).toHaveText(/Update ready/);
    await old.reload();
    await expect(old.locator('script[type="module"]')).toHaveAttribute("src", `/${entryA}`);
    await expect(old.locator(".flat-screen")).toHaveCount(2);
    expect(await old.evaluate(async (entry) => (await fetch(`/${entry}`)).ok, entryA)).toBe(true);
    await old.close();

    await expect.poll(async () => {
      const next = await context.newPage();
      try {
        await next.goto(url);
        // An online navigation can see the new HTML before its worker takes control.
        const controlled = await next.evaluate(() => Boolean(navigator.serviceWorker.controller));
        const assets = await cachedAssets(next);
        return controlled && assets.includes(`/${entryB}`) && !assets.includes(`/${entryA}`)
          && await next.locator('script[type="module"]').getAttribute("src") === `/${entryB}`;
      } finally {
        await next.close();
      }
    }).toBe(true);
    const cached = await context.newPage();
    await context.setOffline(true);
    await cached.goto(url);
    await expect(cached.locator('script[type="module"]')).toHaveAttribute("src", `/${entryB}`);
    await expect(cached.locator(".flat-screen")).toHaveCount(2);
    const assets = await cachedAssets(cached);
    expect(assets).not.toContain(`/${entryA}`);
    expect(assets.every((name) => !/Stage-|\.meshbin|\/cores\//.test(name))).toBe(true);
    expect(release.stageRequested()).toBe(false);
  } finally {
    await context.close();
    await release.close();
  }
});

test("a staged release preserves the selected 3D assets and warmed core before an offline reopen", async ({ browser }) => {
  test.setTimeout(100_000);
  const release = await stagedRelease(dist);
  const { entryA, entryB, lowScene, newCore, oldCore, stageB, url } = release;
  const context = await browser.newContext();
  try {
    const flat = await context.newPage();
    await seedView(flat, "flat");
    await flat.goto(url);
    await ready(flat);
    await flat.reload();
    await expect.poll(() => flat.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    const three = await context.newPage();
    await useLowGraphics(three);
    await three.addInitScript(() => {
      const key = "dualscreen:v1";
      const profile = JSON.parse(localStorage.getItem(key) ?? "{}");
      localStorage.setItem(key, JSON.stringify({ ...profile, state: { ...profile.state, view: "3d" } }));
    });
    await three.goto(url);
    await expect(three.locator(".startup-scene.live")).toBeAttached({ timeout: 35_000 });
    // Use the same worker message a successful local game launch sends.
    await three.evaluate(() => navigator.serviceWorker.controller!.postMessage({ type: "warm-emulator", variant: "standard" }));
    await expect.poll(() => cachedAssets(three)).toEqual(expect.arrayContaining([...lowScene, ...oldCore]));
    await expect(flat.locator(".flat-screen")).toHaveCount(2);

    // Existing released workers predate the static asset inventory marker.
    await three.evaluate(async () => {
      const name = (await caches.keys()).find((key) => key.startsWith("dualscreen:offline:"))!;
      await (await caches.open(name)).delete(new URL("_offline-inventory", location.href).href);
    });

    const update = () => three.evaluate(() => {
      void navigator.serviceWorker.getRegistration().then((registration) => registration?.update()).catch(() => {});
    });
    release.publish();
    await update();
    await expect.poll(release.stageRequested, { timeout: 15_000 }).toBe(true);
    // The next release is blocked on a required scene asset. The older Flat and
    // 3D tabs may both suggest closing every window only after that asset lands.
    for (const page of [three, flat]) {
      await expect(page.getByText(/^Update ready\./)).toHaveCount(0);
    }

    release.releaseStage(503);
    await expect.poll(() => three.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(registration?.installing || registration?.waiting);
    })).toBe(false);
    await expect(three.locator('script[type="module"]')).toHaveAttribute("src", `/${entryA}`);
    expect(await cachedAssets(three)).toEqual(expect.arrayContaining([...lowScene, ...oldCore]));
    expect(await cachedAssets(three)).not.toContain(`/${entryB}`);

    release.holdStage();
    await update();
    await expect.poll(release.stageRequested, { timeout: 15_000 }).toBe(true);
    release.releaseStage();
    for (const page of [three, flat]) {
      await expect(page.getByText(/^Update ready\./)).toBeVisible({ timeout: 15_000 });
    }

    await context.setOffline(true);
    await three.close();
    await flat.close();
    const reopened = await context.newPage();
    await reopened.goto(url);
    await expect(reopened.locator('script[type="module"]')).toHaveAttribute("src", `/${entryB}`);
    await expect(reopened.locator(".startup-scene.live")).toBeAttached({ timeout: 35_000 });
    const unavailable = await reopened.evaluate(async (paths) => Promise.all(paths.map(async (path) => {
      const available = await fetch(path).then((response) => response.ok, () => false);
      return available ? null : path;
    })), [`/${stageB}`, ...newCore]);
    expect(unavailable.filter(Boolean)).toEqual([]);
  } finally {
    await context.close();
    await release.close();
  }
});

test("preview publishes the staged release with an older console tab still open", async ({ browser }) => {
  const release = await stagedRelease(dist, true);
  const context = await browser.newContext();
  try {
    const old = await context.newPage();
    await seedView(old, "flat");
    await old.goto(release.url);
    await ready(old);
    await old.reload();
    await expect.poll(() => old.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    release.publish();
    release.releaseStage();
    await old.evaluate(() => navigator.serviceWorker.getRegistration().then(registration => registration?.update()));
    await expect.poll(() => old.evaluate(async () => {
      const cache = (await caches.keys()).find(name => name.endsWith("test-release-next"));
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(cache && !registration?.waiting && !registration?.installing);
    })).toBe(true);

    const next = await context.newPage();
    await next.goto(release.url);
    await expect(next.locator('script[type="module"]')).toHaveAttribute("src", `/${release.entryB}`);
    await expect(old.locator('script[type="module"]')).toHaveAttribute("src", `/${release.entryA}`);
    await expect(old.getByText(/^Update ready\./)).toHaveCount(0);
    expect(await old.evaluate(async (url) => (await fetch(url)).ok, `/${release.entryA}`)).toBe(true);
  } finally {
    await context.close();
    await release.close();
  }
});
