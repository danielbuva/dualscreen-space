import { expect, test, type Page } from "./test";
import type { System } from "../../client/src/os/System";
import type { TouchEvent } from "../../client/src/os/types";
import { useLowGraphics } from "./helpers";

async function openConsole(page: Page, view: "3d" | "flat") {
  await page.addInitScript((view) => {
    if (localStorage.getItem("dualscreen:v1")) return;
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view }, version: 4 }));
  }, view);
  await page.goto("/");
  await expect(page.getByTestId("orientation-normal")).toHaveAttribute("aria-checked", "true");
}

async function startTouchProbe(page: Page) {
  await page.evaluate(() => {
    const { system }: { system: System } = (window as any).__dualscreen;
    const touches: TouchEvent[] = [];
    const id = "orientation-probe";
    system.register(id, () => ({
      id, touches,
      start({ screens }) {
        screens.top.ctx.fillStyle = "#00ff00";
        screens.bottom.ctx.fillStyle = "#ff0000";
        for (const screen of Object.values(screens)) {
          screen.ctx.fillRect(95, 48, 1, 1);
          screen.present();
        }
      },
      stop() {},
      frame: () => false,
      touch(event) { touches.push(event); },
      button() {},
    }));
    system.powerOn(id);
  });
}

function touches(page: Page): Promise<TouchEvent[]> {
  return page.evaluate(() => (window as any).__dualscreen.app.touches);
}

function expectPixel(event: TouchEvent, x: number, y: number) {
  expect(Math.abs(event.x - x)).toBeLessThan(2);
  expect(Math.abs(event.y - y)).toBeLessThan(2);
}

test("HUD orientation persists across reload", async ({ page }) => {
  await openConsole(page, "flat");
  const left = page.getByTestId("orientation-book-left");
  const right = page.getByTestId("orientation-book-right");
  await expect(left).toHaveAccessibleName("Book L, touch screen on the left");
  await expect(right).toHaveAccessibleName("Book R, touch screen on the right");
  await left.click();
  await expect(left).toHaveAttribute("aria-checked", "true");
  await page.reload();
  await expect(left).toHaveAttribute("aria-checked", "true");
  await left.press("ArrowLeft");
  await expect(right).toBeFocused();
  await expect(right).toHaveAttribute("aria-checked", "true");
  await page.reload();
  await expect(right).toHaveAttribute("aria-checked", "true");
});

test.describe("flat book view", () => {
  test.use({ hasTouch: true });

  for (const { orientation, viewport, visualX, visualY } of [
    { orientation: "book-right", viewport: { width: 390, height: 844 }, visualX: 48, visualY: 160 },
    { orientation: "book-left", viewport: { width: 667, height: 375 }, visualX: 143, visualY: 95 },
  ]) {
    test(`${orientation} fits the phone and sends taps to the logical pixel`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openConsole(page, "flat");
      await page.getByTestId(`orientation-${orientation}`).tap();
      await startTouchProbe(page);
      const top = page.getByTestId("flat-top");
      const bottom = page.getByTestId("flat-bottom");
      const hud = (await page.getByTestId("orientation").boundingBox())!;
      const controls = (await page.locator(".flat-controls").boundingBox())!;
      const topBox = (await top.boundingBox())!;
      const bottomBox = (await bottom.boundingBox())!;
      for (const box of [topBox, bottomBox, controls]) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(hud.y);
        expect(box.y + box.height).toBeLessThan(viewport.height);
      }
      const [first, second] = orientation === "book-right" ? [topBox, bottomBox] : [bottomBox, topBox];
      expect(first.x + first.width).toBeLessThan(second.x);
      expect(first.y).toBeCloseTo(second.y);
      expect(bottomBox.width / bottomBox.height).toBeCloseTo(3 / 4);

      for (const [canvas, expected] of [[top, [0, 255, 0, 255]], [bottom, [255, 0, 0, 255]]] as const) {
        const pixel = await canvas.evaluate((node, [x, y]) =>
          Array.from((node as HTMLCanvasElement).getContext("2d")!.getImageData(x, y, 1, 1).data),
        [visualX, visualY]);
        expect(pixel).toEqual(expected);
      }
      await page.touchscreen.tap(
        bottomBox.x + (visualX + 0.5) * bottomBox.width / 192,
        bottomBox.y + (visualY + 0.5) * bottomBox.height / 256,
      );
      const events = await touches(page);
      expect(events.map(({ phase }) => phase)).toEqual(["down", "up"]);
      for (const event of events) expectPixel(event, 95.5, 48.5);
    });
  }
});

interface Projection {
  x: number;
  y: number;
  z: number;
}

interface ProjectedScreens {
  top: Projection[];
  bottom: Projection[];
  touchPoint: Projection;
}

function projectScreens(page: Page, point?: { x: number; y: number }): Promise<ProjectedScreens | null> {
  return page.evaluate((point) => (window as any).__dualscreen.projectScreens?.(point) ?? null, point);
}

test("3D Play frames both book orientations and its touch bridge follows the LCD plane", async ({ page }) => {
  test.setTimeout(120_000);
  await useLowGraphics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1080, height: 720 });
  await openConsole(page, "3d");
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => projectScreens(page), { timeout: 60_000 }).not.toBeNull();
  await startTouchProbe(page);
  const pixel = { x: 100.5, y: 66.5 };

  for (const right of [true, false]) {
    if (!right) await page.setViewportSize({ width: 360, height: 900 });
    await page.getByTestId(right ? "orientation-book-right" : "orientation-book-left").click();
    const viewport = page.viewportSize()!;
    const hud = (await page.locator(".hud").boundingBox())!;
    const start = hud.y < viewport.height / 2 ? hud.y + hud.height : 0;
    const end = hud.y < viewport.height / 2 ? viewport.height : hud.y;
    const inside = ({ x, y, z }: Projection) => x > 0 && x < viewport.width && y > start
      && y < end && Math.abs(z) < 1;
    await expect.poll(async () => {
      const screens = await projectScreens(page);
      if (!screens) return false;
      const [first, second] = right ? [screens.top, screens.bottom] : [screens.bottom, screens.top];
      const [tl, tr] = screens.bottom;
      return [...first, ...second].every(inside)
        && Math.max(...first.map(({ x }) => x)) < Math.min(...second.map(({ x }) => x))
        && Math.abs(tl.x - tr.x) < 4 && (right ? tl.y - tr.y : tr.y - tl.y) > 50;
    }, { timeout: 30_000 }).toBe(true);

    const { touchPoint } = (await projectScreens(page, pixel))!;
    const outside = { x: 268, y: 84 };
    const { touchPoint: dragPoint } = (await projectScreens(page, outside))!;
    const before = (await touches(page)).length;
    await page.mouse.move(touchPoint.x, touchPoint.y);
    await page.mouse.down();
    await page.mouse.move(dragPoint.x, dragPoint.y);
    await page.mouse.up();
    const events = (await touches(page)).slice(before);
    expect(events.map(({ phase }) => phase)).toEqual(["down", "move", "up"]);
    expectPixel(events[0], pixel.x, pixel.y);
    for (const event of events.slice(1)) expectPixel(event, outside.x, outside.y);
  }
});
