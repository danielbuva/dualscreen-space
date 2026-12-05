import { openConsoleMenu, revealSessionCode } from "./helpers";
import { expect, test, type Page } from "@playwright/test";

async function storedLiteDigest(page: Page) {
  const document = await page.request.get("/");
  const digest = (await document.text()).match(/console-lite-([a-f0-9]{64})\.meshbin/)?.[1];
  if (!digest) throw new Error("The production index is missing the DS Lite mesh digest");
  return digest;
}

for (const { model, chunk } of [
  { model: "lite", chunk: "DSLite" },
  { model: "dsi", chunk: "DSi" },
]) {
  test(`the index preloads a saved ${model} model`, async ({ page }) => {
    await page.addInitScript((selected) => {
      localStorage.setItem("dualscreen:v1", JSON.stringify({
        state: { view: "3d", hardware: { model: selected } },
        version: 4,
      }));
    }, model);

    // Prove that the requests originate from the index, without executing the app.
    await page.route("**/assets/index-*.js", (route) => route.abort());
    const geometry = page.waitForRequest((request) => new RegExp(`/console-${model}-[a-f0-9]+\\.meshbin$`).test(request.url()));
    await page.goto("/", { waitUntil: "commit" });
    const early = page.locator('link[rel="modulepreload"][data-console-chunk]');
    await expect(early.and(page.locator('link[href*="/Stage-"]'))).toHaveCount(1);
    await expect(early.and(page.locator(`link[href*="/${chunk}-"]`))).toHaveCount(1);
    await expect(early.and(page.locator('link[href*="/react-three-fiber.esm-"]'))).toHaveCount(0);
    expect(await geometry).toBeTruthy();
  });
}

test("the index preloads the returning renderer while the device lease is pending", async ({ context, page }) => {
  const digest = await storedLiteDigest(page);
  await page.addInitScript((value) => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    localStorage.setItem("dualscreen:stored-shapes", value);
    const open = indexedDB.open;
    indexedDB.open = function (...args) {
      document.documentElement.dataset.deviceDatabaseOpened = "";
      return open.apply(this, args);
    };
  }, digest);

  const lockOwner = await context.newPage();
  await lockOwner.route("**/startup-lock-fixture", (route) => route.fulfill({ contentType: "text/html", body: "Device lease fixture" }));
  await lockOwner.goto("/startup-lock-fixture");
  await lockOwner.evaluate(() => new Promise<void>((acquired) => {
    void navigator.locks.request("dualscreen-device-session", () => new Promise<void>(() => acquired()));
  }));
  try {
    const renderer = page.waitForRequest((request) => /\/react-three-fiber\.esm-[^/]+\.js$/.test(request.url()));
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await renderer;
    await expect(page.locator('link[data-console-chunk][href*="/react-three-fiber.esm-"]')).toHaveCount(1);
    await expect(page.locator(".app")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("data-device-database-opened");
    expect(await page.evaluate(() => Object.hasOwn(window, "__dualscreenGeometryPreload"))).toBe(false);
  } finally {
    await lockOwner.close();
  }
});

test("the index does not preload any 3D assets for saved flat view", async ({ page }) => {
  await page.addInitScript((digest) => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view: "flat" }, version: 4 }));
    localStorage.setItem("dualscreen:stored-shapes", digest);
  }, await storedLiteDigest(page));

  const geometry: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".meshbin")) geometry.push(request.url());
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".flat")).toBeVisible();
  await expect(page.locator("link[data-console-chunk]")).toHaveCount(0);
  expect(geometry).toEqual([]);
});

for (const returning of [false, true]) {
  test(`a failed ${returning ? "returning" : "first-visit"} 3D scene download leaves the flat console and controls available`, async ({ page }) => {
    if (returning) await page.addInitScript((digest) => {
      localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
      localStorage.setItem("dualscreen:stored-shapes", digest);
      localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "high" }));
    }, await storedLiteDigest(page));
    await page.route("**/assets/Stage-*.js", (route) => route.abort());
    await page.goto("/", { waitUntil: "domcontentloaded" });

    await expect(page.locator(".flat canvas.touch")).toBeVisible({ timeout: 15_000 });
    await openConsoleMenu(page);
    await expect(page.getByRole("group", { name: "Console model" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("dualscreen:v1") ?? "{}").state?.view)).toBe("flat");
  });
}

test("an explicit low detail override suppresses the final mesh preload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "high", overrides: { detail: "low" } })));
  await page.route("**/assets/index-*.js", (route) => route.abort());
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('link[data-console-chunk][href*="/Stage-"]')).toHaveCount(1);
  expect(await page.evaluate(() => Object.hasOwn(window, "__dualscreenGeometryPreload"))).toBe(false);
});

test("software Auto cancels an unclaimed final geometry preload", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The Chromium project selects SwiftShader.");
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    const fetchOriginal = window.fetch;
    window.fetch = (input, options) => {
      if (typeof input === "string" && /\/console-lite-[a-f0-9]+\.meshbin$/.test(input)) {
        options?.signal?.addEventListener("abort", () => { document.documentElement.dataset.geometryPreloadAborted = ""; });
      }
      return fetchOriginal.call(window, input, options);
    };
  });
  let releaseLoader!: () => void;
  const loader = new Promise<void>((resolve) => { releaseLoader = resolve; });
  await page.route("**/assets/loadModel-*.js", async (route) => {
    await loader;
    await route.continue();
  });

  const geometry = page.waitForRequest((request) => /\/console-lite-[a-f0-9]+\.meshbin$/.test(request.url()));
  try {
    await page.goto("/", { waitUntil: "commit" });
    await geometry;
    await expect(page.locator("html")).toHaveAttribute("data-geometry-preload-aborted", "", { timeout: 15_000 });
    expect(await page.evaluate(() => Object.hasOwn(window, "__dualscreenGeometryPreload"))).toBe(false);
  } finally {
    releaseLoader();
  }
  const canvas = page.locator(".startup-scene.live .stage canvas");
  await expect(canvas).toBeAttached({ timeout: 40_000 });
  expect(await canvas.evaluate((element: HTMLCanvasElement) => element.getContext("webgl2")?.getContextAttributes()?.antialias)).toBe(false);
});

test("software Auto cancels adopted High work without building final geometry", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The Chromium project selects SwiftShader and supports transferable streams.");
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    const frame = window.requestAnimationFrame.bind(window);
    const post = Worker.prototype.postMessage;
    const terminate = Worker.prototype.terminate;
    let highWorker: Worker | undefined;

    // Let the real worker adopt the HTML response before allowing the capability probe.
    const giveUpAt = performance.now() + 10_000;
    window.requestAnimationFrame = (callback) => frame(function waitForAdoption(now) {
      if (highWorker || now >= giveUpAt) callback(now);
      else frame(waitForAdoption);
    });
    Worker.prototype.postMessage = function (message) {
      if (message.kind === "procedural") document.documentElement.dataset.proceduralStartup = "";
      if (message.kind !== "preloaded-stream" || highWorker) return Reflect.apply(post, this, arguments);
      highWorker = this;
      document.documentElement.dataset.adoptedHigh = String(!Object.hasOwn(window, "__dualscreenGeometryPreload"));
      window.requestAnimationFrame = frame;
      // Pass through the actual bytes and withhold EOF, keeping the adopted worker pending.
      const body = message.body.pipeThrough(new TransformStream({ flush: () => new Promise<void>(() => {}) }));
      return post.call(this, { ...message, body }, [body]);
    };
    Worker.prototype.terminate = function () {
      if (this === highWorker) document.documentElement.dataset.terminatedHigh = "";
      return terminate.call(this);
    };
  });

  await page.goto("/", { waitUntil: "commit" });
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-adopted-high", "true", { timeout: 15_000 });
  await expect(root).toHaveAttribute("data-terminated-high", "", { timeout: 15_000 });
  const canvas = page.locator(".startup-scene.live .stage canvas");
  await expect(canvas).toBeAttached({ timeout: 40_000 });
  expect(await canvas.evaluate((element: HTMLCanvasElement) => element.getContext("webgl2")?.getContextAttributes()?.antialias)).toBe(false);
  expect(await root.getAttribute("data-procedural-startup")).toBeNull();
});

test("software Auto reuses the returning preload graph and draws Low with a saved High mesh", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The Chromium project selects SwiftShader.");
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const work: string[] = [];
    Object.assign(window, { work });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message) {
      work.push(message.kind === "baked" ? new URL(message.url).pathname : message.kind);
      return Reflect.apply(post, this, arguments);
    };
    if (sessionStorage.getItem("seeded-high")) return;
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    sessionStorage.setItem("seeded-high", "1");
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "high" }));
  });

  await page.goto("/?s=WARMSOFT");
  const canvas = page.locator(".startup-scene.live .stage canvas");
  await expect(canvas).toBeAttached({ timeout: 40_000 });
  expect(await canvas.evaluate((element: HTMLCanvasElement) => element.getContext("webgl2")?.getContextAttributes()?.antialias)).toBe(true);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("dualscreen:stored-shapes")), { timeout: 20_000 })
    .toMatch(/^[a-f0-9]{64}(?:\||$)/);

  await page.evaluate(() => localStorage.removeItem("dualscreen:graphics"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('link[data-console-chunk][href*="react-three-fiber.esm-"]')).toHaveCount(1);
  await expect(canvas).toBeAttached({ timeout: 40_000 });
  expect(await canvas.evaluate((element: HTMLCanvasElement) => element.getContext("webgl2")?.getContextAttributes()?.antialias)).toBe(false);
  expect(await page.evaluate(() => (window as Window & { work: string[] }).work))
    .toEqual([expect.stringMatching(/\/console-preview-lite-[a-f0-9]+\.meshbin$/)]);
});

for (const font of ["system", "Arial", "wider Arial"]) {
  test(`the wide stock poster stays fixed when the console menu opens with ${font} fonts`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({
      version: 5, state: { hardware: { model: "lite" } },
    })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    if (font !== "system") {
      await page.route("**/assets/index-*.css", async (route) => {
        const css = await route.fetch();
        const wider = font === "wider Arial" ? ".hud :is(button, select) { letter-spacing: 1px; }" : "";
        await route.fulfill({ contentType: "text/css", body: await css.text() + `\n:root { font-family: Arial, sans-serif; } ${wider}` });
      });
    }
    let resumeScene!: () => void;
    const sceneReady = new Promise<void>((resolve) => { resumeScene = resolve; });
    await page.route("**/assets/Stage-*.js", async (route) => {
      await sceneReady;
      await route.continue();
    });
    try {
      await page.goto("/?s=FRAMING", { waitUntil: "domcontentloaded" });
      const poster = page.locator(".scene-poster");
      await expect(poster).toHaveAttribute("src", "/console-posters/lite-1440x900.webp");
      await expect.poll(() => poster.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1440);
      const before = await poster.boundingBox();
      await openConsoleMenu(page);
      await expect(page.getByRole("button", { name: "Flat view" })).toBeVisible();
      expect(await poster.boundingBox()).toEqual(before);
      const hud = await page.locator(".hud").boundingBox();
      const menu = await page.getByRole("complementary", { name: "Console menu" }).boundingBox();
      if (hud!.y > page.viewportSize()!.height / 2) {
        expect(menu!.y + menu!.height).toBeLessThanOrEqual(hud!.y + 2);
      } else {
        expect(menu!.y).toBeGreaterThanOrEqual(hud!.y + hud!.height - 2);
      }
      await page.getByRole("button", { name: "Invite a friend", exact: true }).click({ trial: true });
    } finally {
      resumeScene();
    }
  });
}

test("a short 3D viewport keeps power and the console controls operable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low" }));
  });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "3D console" })).toBeVisible();
  await openConsoleMenu(page);
  await expect(page.getByRole("button", { name: "Flat view" })).toBeVisible();
  const power = page.getByTestId("power-on");
  const themeButton = page.getByRole("button", { name: "Theme", exact: true });
  const appearance = page.getByRole("radio", { name: "System", exact: true });
  await themeButton.click();
  for (const control of [appearance, power]) {
    if (control === power) await themeButton.press("Escape");
    await control.click({ trial: true });
    expect(await control.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    })).toBe(true);
  }
  await power.click();
  await expect(power).toHaveCount(0);
  await openConsoleMenu(page);
  await page.getByRole("button", { name: /^Games/ }).click();
  await expect(page.getByRole("dialog", { name: "Your game cards" })).toBeVisible();
  await expect(page.getByTestId("games-import")).toBeVisible();
  const shelf = page.locator(".menu-branch-body").filter({ has: page.getByTestId("games-import") });
  expect(await shelf.evaluate(menu => menu.scrollWidth === menu.clientWidth)).toBe(true);
});

test("a long private code keeps the desktop and phone side menu usable", async ({ page }) => {
  const code = "W".repeat(32);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?s=${code}`);
  await openConsoleMenu(page);
  const invite = page.getByRole("button", { name: "Invite a friend", exact: true });
  const consoleModel = page.getByRole("group", { name: "Console model" }).locator('button[aria-pressed="true"]');
  await expect(await revealSessionCode(page)).toHaveText(code);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    expect(await page.locator(".side-menu").evaluate(menu => menu.scrollWidth === menu.clientWidth)).toBe(true);
    await invite.click({ trial: true });
    await consoleModel.click({ trial: true });
  }
});
