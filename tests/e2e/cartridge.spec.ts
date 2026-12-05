import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { openConsoleMenu, useLowGraphics } from "./helpers";

const fixture = fileURLToPath(new URL("../fixtures/roms/dist/dual-screen-input.nds", import.meta.url));
const canvas = ".startup-scene.live .stage canvas";

test.skip(process.env.VITE_SCENE_HOOK !== "1", "Projects the 3D cartridge and slot using the scene hook.");
test.use({ viewport: { width: 1200, height: 800 }, hasTouch: true });

async function prepareShelf(page: Page) {
  await useLowGraphics(page);
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    const clicks: number[] = [];
    (window as any).cartridgeClicks = clicks;
    window.addEventListener("pointerdown", (event) => {
      if (event.target instanceof HTMLCanvasElement) (window as any).cardPointer = event.pointerId;
    }, true);
    const connect = BiquadFilterNode.prototype.connect;
    Object.defineProperty(BiquadFilterNode.prototype, "connect", {
      value: function (this: BiquadFilterNode, ...args: unknown[]) {
        clicks.push(Math.round(this.frequency.value));
        return Reflect.apply(connect, this, args);
      },
    });
  });
  await page.goto("/?s=CARDSLOT");
  await expect(page.locator(canvas)).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  await openConsoleMenu(page);
  const games = page.getByTestId("games-chip");
  await games.click();
  await page.getByTestId("games-file").setInputFiles(fixture);
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  await games.click();
  // Move the camera around to the rear edge, as a player would with orbit controls.
  await page.evaluate(() => {
    const { controls, camera } = (window as any).__scene;
    controls.dispatchEvent({ type: "start" });
    controls.target.set(2, 0, 1);
    camera.position.set(8, 5, -24);
    controls.update();
    controls.dispatchEvent({ type: "end" });
  });
  await page.waitForFunction(() => (window as any).__scene.scene.getObjectByName("Game card"));
}

/** Coordinates come from the rendered meshes. Gestures use the page's pointer handlers. */
async function cardPoints(page: Page) {
  return page.evaluate(() => {
    const { gl, scene, camera } = (window as any).__scene;
    const slot = scene.getObjectByName("Cartridge slot");
    const card = scene.getObjectByName("Game card");
    const rect = gl.domElement.getBoundingClientRect();
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const project = (v: typeof card.position) => {
      const p = v.project(camera);
      return { x: rect.left + (1 + p.x) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
    };
    const at = (x: number, travel: number) => project(slot.localToWorld(card.position.clone().set(x, 1.65 - travel, 0)));
    const offset = slot.worldToLocal(card.getWorldPosition(card.position.clone()));
    return {
      shelf: at(offset.x, 1.65 - offset.y),
      entry: at(0, 0),
      midway: at(0, 1.5),
      deep: at(0, 3.29),
      clear: at(0, -3.6),
      grip: project(card.localToWorld(card.position.clone().set(0, 1.62, -0.15))),
      travel: 1.65 - offset.y,
      cardPosition: card.position.toArray(),
    };
  });
}

const connected = (page: Page) => page.evaluate(() => !!(window as any).__dualscreen.system.cartridge);
const clicks = (page: Page) => page.evaluate(() => (window as any).cartridgeClicks as number[]);
const travel = async (page: Page) => (await cardPoints(page)).travel;

async function dragToSlot(page: Page) {
  const points = await cardPoints(page);
  await page.mouse.move(points.shelf.x, points.shelf.y);
  await page.mouse.down();
  await page.mouse.move(points.entry.x, points.entry.y, { steps: 16 });
  await page.mouse.move(points.midway.x, points.midway.y, { steps: 6 });
  return points;
}

test("dragging aligns and slides the card, and only a full push latches it", async ({ page }) => {
  test.setTimeout(120_000);
  await prepareShelf(page);
  const rest = (await cardPoints(page)).cardPosition;
  await dragToSlot(page);
  await expect.poll(() => travel(page)).toBeGreaterThan(1.2);
  expect(await travel(page)).toBeLessThan(1.8);
  expect(await connected(page)).toBe(false);
  await page.mouse.up();
  await expect.poll(async () => {
    const position = (await cardPoints(page)).cardPosition;
    return position.every((value: number, i: number) => Math.abs(value - rest[i]) < 1e-6);
  }).toBe(true);
  expect(await clicks(page)).toEqual([]);

  const points = await dragToSlot(page);
  await page.mouse.move(points.deep.x, points.deep.y, { steps: 8 });
  await expect.poll(() => travel(page)).toBeGreaterThan(2.85);
  expect(await connected(page)).toBe(false);
  await page.mouse.up();
  await expect.poll(() => connected(page)).toBe(true);
  // Seat cue: latch click, then the card landing (two noise layers).
  await expect.poll(() => clicks(page)).toHaveLength(2);
});

test("push-push holds, cancels and reseats, and a running game closes only when pulled clear", async ({ page }) => {
  test.setTimeout(120_000);
  await prepareShelf(page);
  const shelf = (await cardPoints(page)).shelf;
  await page.touchscreen.tap(shelf.x, shelf.y);
  await expect.poll(() => connected(page)).toBe(true);
  await page.evaluate(() => {
    const d = (window as any).__dualscreen;
    d.system.powerOn();
    d.system.launch("game");
  });
  await page.waitForFunction(() => (window as any).__dualscreen.app?.state?.phase === "running");
  await page.evaluate(() => {
    const w = window as any;
    w.runningCard = w.__dualscreen.system.cartridge;
    w.runningGame = w.__dualscreen.app;
    w.cartridgeClicks.length = 0;
  });
  const sameGame = () => page.evaluate(() => {
    const w = window as any;
    return w.__dualscreen.app === w.runningGame && w.__dualscreen.system.cartridge === w.runningCard;
  });
  const press = async () => {
    const { grip } = await cardPoints(page);
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
  };

  await press();
  await expect.poll(() => travel(page)).toBeGreaterThan(3.19);
  const pressed = await clicks(page);
  expect(pressed).toHaveLength(1);
  await page.locator(canvas).dispatchEvent("pointercancel", { bubbles: true, pointerId: await page.evaluate(() => (window as any).cardPointer) });
  await page.mouse.up();
  await expect.poll(() => travel(page)).toBeLessThan(3.12);
  expect(await clicks(page)).toEqual(pressed);
  expect(await sameGame()).toBe(true);

  await press();
  await expect.poll(() => travel(page)).toBeGreaterThan(3.19);
  await page.mouse.up();
  await expect.poll(() => travel(page)).toBeLessThan(2.4);
  const poppedClicks = await clicks(page);
  // Press (one noise layer), then eject (spring and thock).
  expect(poppedClicks).toHaveLength(4);
  expect(poppedClicks[0]).toBe(poppedClicks[1]);
  expect(poppedClicks[2]).not.toBe(poppedClicks[1]);
  expect(await sameGame()).toBe(true);

  await page.emulateMedia({ reducedMotion: "reduce" });
  let { grip } = await cardPoints(page);
  await page.touchscreen.tap(grip.x, grip.y);
  await expect.poll(() => travel(page)).toBeGreaterThan(3.06);
  await expect.poll(() => clicks(page)).toHaveLength(7);
  expect(await sameGame()).toBe(true);

  ({ grip } = await cardPoints(page));
  await page.touchscreen.tap(grip.x, grip.y);
  await expect.poll(() => travel(page)).toBeLessThan(2.4);
  const { grip: popped, clear } = await cardPoints(page);
  await page.mouse.move(popped.x, popped.y);
  await page.mouse.down();
  await page.mouse.move(clear.x, clear.y, { steps: 16 });
  await page.mouse.up();
  await expect.poll(() => connected(page)).toBe(false);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.activeAppId)).toBe("card-error");
});
