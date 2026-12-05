import { expect, test, type Page } from "@playwright/test";
import type { TouchEvent } from "../../client/src/os/types";
import type { System } from "../../client/src/os/System";
import { openConsoleMenu, useLowGraphics } from "./helpers";

test("3D environments load on demand, retain book framing and remember lighting", async ({ page }) => {
  test.setTimeout(100_000);
  await useLowGraphics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const modules: string[] = [];
  page.on("request", request => {
    const name = new URL(request.url()).pathname.match(/\/(EnvironmentControls|Interior|Desk|Bedroom)-[^/]+\.js$/)?.[1];
    if (name) modules.push(name);
  });
  const dialog = page.getByRole("dialog", { name: "Graphics" });
  const open = async () => {
    await openConsoleMenu(page);
    await page.getByRole("group", { name: "Console model" }).locator('button[aria-pressed="true"]').focus();
    await page.getByRole("button", { name: "Graphics", exact: true }).click();
  };
  const expand = () => dialog.getByText("Environments", { exact: true }).click();
  const scene = dialog.getByRole("combobox", { name: "Scene", exact: true });
  const lighting = dialog.getByRole("combobox", { name: "Lighting", exact: true });
  await page.goto("/?s=ROOMS");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 45_000 });
  await page.getByRole("button", { name: "Open lid", exact: true }).click();
  await page.waitForFunction(() => (window as any).__dualscreen.system.lidOpen);
  await page.getByTestId("orientation-book-right").click();
  const screens = () => page.evaluate(() => {
    const corners = (window as any).__dualscreen.projectScreens?.();
    if (!corners) return null;
    // Book R: the screens sit side by side, top screen on the left.
    const centre = (points: { x: number; y: number }[]) => points.reduce((c, p) => ({ x: c.x + p.x / 4, y: c.y + p.y / 4 }), { x: 0, y: 0 });
    const top = centre(corners.top), bottom = centre(corners.bottom);
    if (bottom.x - top.x <= Math.abs(bottom.y - top.y)) return null;
    return [...corners.top, ...corners.bottom].map((p: { x: number; y: number }) => [Math.round(p.x), Math.round(p.y)]);
  });
  // The first-visit (closed-lid) framing hands over to the book pose; wait until it holds still.
  let book: Awaited<ReturnType<typeof screens>> = null;
  await expect.poll(async () => {
    const previous = JSON.stringify(book);
    book = await screens();
    return book !== null && JSON.stringify(book) === previous;
  }, { intervals: [100, 200, 250] }).toBe(true);
  await open();
  await expect(dialog).toBeVisible();

  await expect(scene).toHaveValue("minimal");
  expect(modules).toEqual(["EnvironmentControls"]);
  await scene.selectOption("desk");
  await expect.poll(() => modules.includes("Desk") && modules.includes("Interior")).toBe(true);
  expect(modules).not.toContain("Bedroom");
  await lighting.selectOption("sunset");
  await dialog.getByRole("button", { name: "Close graphics settings" }).click();
  await expect.poll(screens).toEqual(book);

  await open();
  await scene.selectOption("bedroom");
  await lighting.selectOption("night");
  await expect.poll(() => modules).toContain("Bedroom");
  await dialog.getByRole("button", { name: "Close graphics settings" }).click();
  await expect.poll(screens).toEqual(book);

  // Dispatch through the browser and the 3D LCD hit surface while both the quilt and props are mounted.
  await openConsoleMenu(page);
  await page.getByTestId("power-on").click();
  const touchPoint = await page.evaluate(() => {
    const debug = (window as any).__dualscreen;
    const system: System = debug.system;
    const touch = system.touch.bind(system);
    system.touch = (e: TouchEvent) => {
      if (e.phase === "down") debug.environmentTap = { x: e.x, y: e.y };
      touch(e);
    };
    return debug.projectScreens({ x: 99.5, y: 51.5 }).touchPoint;
  });
  await page.mouse.click(touchPoint.x, touchPoint.y);
  const tap = await page.evaluate(() => (window as any).__dualscreen.environmentTap);
  expect(Math.abs(tap.x - 99.5)).toBeLessThan(2);
  expect(Math.abs(tap.y - 51.5)).toBeLessThan(2);

  modules.length = 0;
  await page.reload();
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 45_000 });
  await expect.poll(() => modules).toContain("Bedroom");
  expect(modules).not.toContain("Desk");
  expect(modules).not.toContain("EnvironmentControls");
  await open();
  await expect(scene).toHaveValue("bedroom");
  await expect(lighting).toHaveValue("night");
  await scene.selectOption("minimal");
  await expect(lighting).toHaveCount(0);
});

test("None exposes the underside and restores the floor orbit limit when you leave it", async ({ page }) => {
  await useLowGraphics(page);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?s=FLOORTEST");
  const openScenes = async () => {
    await openConsoleMenu(page);
    await page.getByRole("button", { name: "Graphics", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Graphics" });

    return dialog.getByRole("combobox", { name: "Scene", exact: true });
  };
  const scene = await openScenes();
  await scene.selectOption("none");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(await openScenes()).toHaveValue("none");
  await page.keyboard.press("Escape");
  // First visits start with the lid closed; orbit around the open console.
  await page.getByRole("button", { name: "Open lid", exact: true }).click();
  await page.waitForFunction(() => (window as any).__dualscreen.system.lidOpen);
  await expect.poll(() => bottomScreenWinding(page)).toBeGreaterThan(0);

  // Drag on the empty scene. From below, the LCD corners wind in reverse.
  await page.mouse.move(100, 500);
  await page.mouse.down();
  await page.mouse.move(100, 350, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => bottomScreenWinding(page)).toBeLessThan(0);

  await (await openScenes()).selectOption("minimal");
  await page.keyboard.press("Escape");
  await expect.poll(() => bottomScreenWinding(page)).toBeGreaterThan(0);
});

function bottomScreenWinding(page: Page) {
  return page.evaluate(() => {
    const corners = (window as any).__dualscreen?.projectScreens?.()?.bottom;
    if (!corners) return 0;
    const [a, b, c] = corners;
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  });
}
