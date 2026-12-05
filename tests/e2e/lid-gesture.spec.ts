import { expect, test, type Page } from "@playwright/test";
import { R, SCREEN_H } from "../../client/src/hardware/dims";
import { LITE_LCD_SEAT, liteInnerTopHeight } from "../../client/src/hardware/models/liteLidSurface";
import { useLowGraphics } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({
    version: 5, state: { hardware: { model: "lite" } },
  })));
});

async function screenPoints(page: Page) {
  return page.evaluate(() => {
    const { top } = (window as any).__dualscreen.projectScreens();
    const [a, b, c, d] = top;
    const edge = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const rise = { x: edge.x - (c.x + d.x) / 2, y: edge.y - (c.y + d.y) / 2 };
    return {
      grip: { x: edge.x + 0.09 * rise.x, y: edge.y + 0.09 * rise.y },
      lcd: { x: edge.x - rise.x / 2, y: edge.y - rise.y / 2 },
    };
  });
}

async function sideGrip(page: Page, side: number) {
  const z = LITE_LCD_SEAT.z + SCREEN_H / 2 + 0.18;
  const bezel = { y: -R - liteInnerTopHeight(0, z), z };
  return page.evaluate(({ side, bezel }) => {
    const { camera, controls, gl, model } = (window as any).__scene;
    controls.dispatchEvent({ type: "start" });
    const offset = camera.position.clone().set(side * 0.87, 0.60, 0.5).normalize().multiplyScalar(36);
    camera.position.copy(controls.target).add(offset);
    controls.update();
    camera.updateMatrixWorld();
    const shell = model.getObjectByName("Console lid");
    const point = shell.localToWorld(camera.position.clone().set(0, bezel.y, bezel.z)).project(camera);
    const rect = gl.domElement.getBoundingClientRect();
    const closed = shell.parent.localToWorld(camera.position.clone().set(0, 0, bezel.z)).project(camera);
    const upright = shell.parent.localToWorld(camera.position.clone().set(0, bezel.z, 0)).project(camera);
    const dx = (upright.x - closed.x) * rect.width;
    const dy = (closed.y - upright.y) * rect.height;
    const length = Math.hypot(dx, dy);
    return {
      x: rect.left + (1 + point.x) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2,
      dx: dx / length, dy: dy / length, travel: 0.68 * Math.max(400, rect.height),
    };
  }, { side, bezel });
}

const lidAngle = (page: Page) => page.evaluate(() => -(window as any).__scene.model.getObjectByName("Console lid").rotation.x);

test("straight on, only the bezel above the LCD grips the lid", async ({ page }) => {
  test.setTimeout(75_000);
  await useLowGraphics(page);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?s=LIDCHECK");
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 40_000 });
  await page.waitForFunction(() => (window as any).__dualscreen?.projectScreens?.());

  const lock = page.getByRole("button", { name: "Lock camera", exact: true });
  await lock.click();
  const initial = await screenPoints(page);
  await page.mouse.move(initial.lcd.x, initial.lcd.y);
  await page.mouse.down();
  await page.mouse.move(initial.lcd.x, initial.lcd.y + 120, { steps: 8 });
  expect((await screenPoints(page)).lcd.y).toBeCloseTo(initial.lcd.y, 0);
  await page.mouse.up();

  await page.mouse.move(initial.grip.x, initial.grip.y);
  await page.mouse.down();
  await page.mouse.move(initial.grip.x, initial.grip.y + 120, { steps: 8 });
  await expect.poll(async () => (await screenPoints(page)).grip.y).toBeGreaterThan(initial.grip.y + 8);
  await page.mouse.move(initial.grip.x, initial.grip.y, { steps: 8 });
  await expect.poll(async () => (await screenPoints(page)).lcd.y).toBeCloseTo(initial.lcd.y, 0);
  await page.mouse.up();
});

test("side profiles use opposite directions for opening and closing the lid", async ({ page }) => {
  test.skip(process.env.VITE_SCENE_HOOK !== "1", "Uses the instrumented camera to fix the physical viewing angle.");
  test.setTimeout(90_000);
  await useLowGraphics(page);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?s=LIDPROFILE");
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  const lock = page.getByRole("button", { name: "Lock camera", exact: true });
  const angle = () => lidAngle(page);

  for (const side of [-1, 1]) {
    const grip = await sideGrip(page, side);
    await lock.click();
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches(".stage canvas"), grip)).toBe(true);
    const open = await angle();
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x - side * 100, grip.y, { steps: 8 });
    await expect.poll(angle).toBeLessThan(open - 0.2);
    const closed = await angle();
    await page.mouse.move(grip.x + side * 15, grip.y, { steps: 8 });
    await expect.poll(angle).toBeGreaterThan(closed + 0.2);
    await page.mouse.up();
    await expect.poll(angle).toBeCloseTo(open, 1);
    await lock.click();
  }
});

test("closing and reopening the lid reaches both stops during one held drag", async ({ page }) => {
  test.skip(process.env.VITE_SCENE_HOOK !== "1", "Uses a fixed side camera to reach the entire hinge travel.");
  test.setTimeout(90_000);
  await useLowGraphics(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const impacts: number[] = [];
    Object.assign(window, { impacts });
    Object.defineProperty(navigator, "vibrate", { value: (pulse: number) => { impacts.push(pulse); return true; } });
  });
  await page.goto("/?s=LIDIMPACTS");
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  const grip = await sideGrip(page, 1);
  await page.getByRole("button", { name: "Lock camera", exact: true }).click();
  const angle = () => lidAngle(page);
  const impacts = () => page.evaluate(() => (window as any).impacts.slice());
  const open = await angle();
  const moveLid = (distance: number) => page.mouse.move(grip.x + distance * grip.dx, grip.y + distance * grip.dy, { steps: 10 });
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await moveLid(-grip.travel - 5);
  await expect.poll(impacts).toEqual([12]);
  await expect.poll(angle).toBeCloseTo(0, 4);

  await moveLid(-grip.travel + 4);
  await expect.poll(angle).toBeGreaterThan(0);
  await moveLid(-grip.travel - 5);
  await expect.poll(angle).toBeCloseTo(0, 4);
  expect(await impacts()).toEqual([12]);

  await moveLid(5);
  await expect.poll(impacts).toEqual([12, 12]);
  await expect.poll(angle).toBeCloseTo(open, 4);
  await page.mouse.up();
  expect(await impacts()).toEqual([12, 12]);
});
