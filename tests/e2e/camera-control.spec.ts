import { expect, test, type Page } from "@playwright/test";
import { openConsoleMenu, useLowGraphics } from "./helpers";

const corner = (page: Page): Promise<{ x: number; y: number }> => page.evaluate(() =>
  (window as any).__dualscreen.projectScreens().bottom[0]);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({
    version: 5, state: { hardware: { model: "lite" } },
  })));
});

test("the camera orbits by default, locks in place and focuses independently", async ({ page }) => {
  test.setTimeout(75_000);
  await useLowGraphics(page);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?s=CAMERACHECK");
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 45_000 });
  const lock = page.getByRole("button", { name: "Lock camera", exact: true });
  const focus = page.getByRole("button", { name: "Focus", exact: true });
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  const original = await corner(page);
  const distanceFrom = async (anchor: typeof original) => {
    const next = await corner(page);
    return Math.hypot(next.x - anchor.x, next.y - anchor.y);
  };
  const orbit = async () => {
    await page.mouse.move(104, 505);
    await page.mouse.down();
    await page.mouse.move(225, 460, { steps: 8 });
    await page.mouse.up();
  };
  await orbit();
  await expect.poll(() => distanceFrom(original)).toBeGreaterThan(25);

  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  const locked = await corner(page);
  await orbit();
  await page.mouse.wheel(0, -300);
  await expect.poll(() => distanceFrom(locked)).toBeLessThan(0.2);
  await focus.click();
  await expect.poll(() => distanceFrom(original)).toBeLessThan(1);
  await expect(lock).toHaveAttribute("aria-pressed", "true");

  await lock.click();
  await orbit();
  await expect.poll(() => distanceFrom(original)).toBeGreaterThan(25);
  await focus.click();
  await expect.poll(() => distanceFrom(original)).toBeLessThan(1);
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await orbit();
  await expect.poll(() => distanceFrom(original)).toBeGreaterThan(25);
});

test("zoom speed applies to the wheel and persists across reload", async ({ page }) => {
  test.skip(process.env.VITE_SCENE_HOOK !== "1", "Reads the camera distance from the instrumented scene.");
  test.setTimeout(85_000);
  await useLowGraphics(page);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?s=ZOOMSPEED");
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  const distance = () => page.evaluate(() => (window as any).__scene.controls.getDistance());
  const focus = page.getByRole("button", { name: "Focus", exact: true });
  const measureWheel = async () => {
    await focus.click();
    await page.mouse.move(110, 370);
    const start = await distance();
    await page.mouse.wheel(0, -120);
    await expect.poll(distance).toBeLessThan(start);
    return (await distance()) / start;
  };
  const defaultScale = await measureWheel();
  expect(defaultScale).toBeCloseTo(0.95 ** 0.8, 3);

  const open = async () => {
    await openConsoleMenu(page);
    await page.getByRole("button", { name: "Graphics", exact: true }).click();
  };
  await open();
  const speed = page.getByRole("combobox", { name: "Zoom speed" });
  await expect(speed).toHaveValue("0.8");
  await speed.selectOption("1.3");
  await page.getByRole("button", { name: "Close graphics settings" }).click();
  expect(await measureWheel()).toBeLessThan(defaultScale);
  await page.reload();
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  await open();
  await expect(speed).toHaveValue("1.3");
});

test("two touch contacts can twist, pinch and pan independently", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium" || process.env.VITE_SCENE_HOOK !== "1", "Dispatches simultaneous trusted touches through Chromium.");
  test.setTimeout(85_000);
  await useLowGraphics(page);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?s=TOUCHCAMERA");
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  const c = await page.evaluate(() => (window as any).__dualscreen.projectScreens().touchPoint);
  const contacts = (radius: number, angle: number, x = 0, y = 0) => [-1, 1].map((sign, id) => ({
    id, x: c.x + x + sign * radius * Math.cos(angle), y: c.y + y + sign * radius * Math.sin(angle),
  }));
  const state = () => page.evaluate(() => {
    const { camera, controls } = (window as any).__scene;
    const [a, b] = (window as any).__dualscreen.projectScreens().bottom;
    return { angle: Math.atan2(b.y - a.y, b.x - a.x), distance: camera.position.distanceTo(controls.target), target: controls.target.toArray() };
  });
  const start = await state();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: contacts(75, 0) });
  const move = async (radius: number, angle: number, x?: number, y?: number) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: contacts(radius, angle, x, y) });
  };
  await move(75, -Math.PI / 6);
  await expect.poll(async () => (await state()).angle - start.angle).toBeCloseTo(-Math.PI / 6, 2);
  const twist = await state();
  expect(twist.distance).toBeCloseTo(start.distance, 3);
  expect(twist.target).toEqual(start.target);
  await move(100, -Math.PI / 6);
  await expect.poll(async () => (await state()).distance / start.distance).toBeCloseTo((75 / 100) ** 0.8, 2);
  expect((await state()).angle).toBeCloseTo(twist.angle, 2);

  await move(112, Math.PI / 9, 35, 20);
  await expect.poll(async () => (await state()).angle - start.angle).toBeCloseTo(Math.PI / 9, 2);
  const combined = await state();
  expect(combined.distance).toBeLessThan(twist.distance);
  expect(combined.target).not.toEqual(twist.target);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.getByRole("button", { name: "Focus", exact: true }).click();
  await expect.poll(async () => (await state()).angle).toBeCloseTo(start.angle, 3);
});
