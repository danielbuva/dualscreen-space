import { expect, test, type Page } from "@playwright/test";
import { openConsoleMenu, useLowGraphics } from "./helpers";

const centerScreens = (page: Page) => page.evaluate(() => {
  const screens = (window as any).__dualscreen.projectScreens();
  const center = (quad: { x: number; y: number }[]) => ({
    x: quad.reduce((sum, p) => sum + p.x / 4, 0),
    y: quad.reduce((sum, p) => sum + p.y / 4, 0),
  });
  const lcd = center(screens.top);
  const [a, b] = screens.top;
  const edge = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const grip = { x: edge.x + 0.18 * (edge.x - lcd.x), y: edge.y + 0.18 * (edge.y - lcd.y) };
  return { top: grip, bottom: center(screens.bottom) };
});

test("live reduced motion settles the base while the physical lid and orbit still follow the pointer", async ({ page }) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await useLowGraphics(page);
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({
    version: 5, state: { hardware: { model: "lite" } },
  })));
  await page.goto("/?s=SWAY");
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 45_000 });

  const rest = await centerScreens(page);
  await page.mouse.move(rest.top.x, rest.top.y);
  await page.mouse.down();
  await page.mouse.move(rest.top.x, rest.top.y + 70, { steps: 5 });
  const baseTravel = async () => Math.abs((await centerScreens(page)).bottom.y - rest.bottom.y);
  await expect.poll(baseTravel).toBeGreaterThan(0.1);
  await page.emulateMedia({ reducedMotion: "reduce" });

  // The camera stays still in Inspect while the pointer holds the lid. Only
  // the upper LCD should travel as the user continues this same physical drag.
  let lastTop = (await centerScreens(page)).top.y;
  for (const offset of [90, 115, 135]) {
    await page.mouse.move(rest.top.x, rest.top.y + offset, { steps: 3 });
    await expect.poll(async () => (await centerScreens(page)).top.y).toBeGreaterThan(lastTop + 5);
    expect(await baseTravel()).toBeCloseTo(0, 5);
    lastTop = (await centerScreens(page)).top.y;
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.mouse.move(rest.top.x, rest.top.y + 165, { steps: 6 });
  await expect.poll(baseTravel).toBeGreaterThan(0.1);
  await page.mouse.up();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(100, 370);
  await page.mouse.down();
  const beforeOrbit = (await centerScreens(page)).bottom;
  await page.mouse.move(280, 410, { steps: 10 });
  await expect.poll(async () => {
    const current = (await centerScreens(page)).bottom;
    return Math.hypot(current.x - beforeOrbit.x, current.y - beforeOrbit.y);
  }).toBeGreaterThan(10);
  await page.mouse.up();
});

test("enabling reduced motion during a model change seats its first reduced frame", async ({ page }) => {
  test.skip(process.env.VITE_SCENE_HOOK !== "1", "Observes the selected model on each rendered frame.");
  test.setTimeout(70_000);
  await useLowGraphics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?s=SWAP");
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 40_000 });
  await openConsoleMenu(page);
  await page.getByTestId("console-model-dsi").click();
  await page.waitForFunction(() => {
    const scene = (window as any).__scene;
    return scene.rendered && scene.model.getObjectByName("DSi");
  });
  const seated = await page.evaluate(() => (window as any).__scene.model.position.y);
  await page.getByTestId("console-model-lite").click();
  await page.waitForFunction(() => {
    const scene = (window as any).__scene;
    return scene.rendered && !scene.model.getObjectByName("DSi");
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  const lifted = page.evaluate(seated => new Promise<void>(resolve => {
    const bridge = (window as any);
    const { scene, camera } = bridge.__scene;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const render = scene.onAfterRender;
    scene.onAfterRender = function (...args: any[]) {
      render.apply(this, args);
      if (args[2] !== camera || !bridge.__scene.model.getObjectByName("DSi")) return;
      const y = bridge.__scene.model.position.y;
      if (y > seated + 0.01) resolve();
      if (mq.matches) {
        bridge.firstReducedHeight = y;
        scene.onAfterRender = render;
      }
    };
  }), seated);
  await page.getByTestId("console-model-dsi").click();
  await lifted;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => page.evaluate(() => (window as any).firstReducedHeight)).toBe(seated);
});
