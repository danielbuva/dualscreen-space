import { expect, test, type Page } from "@playwright/test";
import { CHAT_EXIT } from "../../client/src/apps/picturechat/layout";
import { openConsoleMenu, closeConsoleMenu, bootIntoPictureChat, center, inkPoint, netState } from "./helpers";

const STROKE_START = inkPoint(135, 27);

async function openRoom(page: Page, nickname = "Alice") {
  await bootIntoPictureChat(page, "INPUT" + Math.random().toString(36).slice(2, 8), nickname);
  await page.evaluate(() => (window as any).__dualscreen.getNet().join(0));
  await expect.poll(() => netState(page, "net.room")).toBe(0);
}

test("closing the lid cancels the stroke without adding ink", async ({ page }) => {
  await openRoom(page);
  const ink = await page.evaluate(({ start, next }) => {
    const { system } = (window as any).__dualscreen;
    const count = () => system.app.composer.bitmap.px.filter(Boolean).length;
    system.touch({ phase: "down", ...start });
    const before = count();
    system.setLid(false);
    system.setLid(true);
    system.touch({ phase: "move", ...next });
    return [before, count()];
  }, { start: STROKE_START, next: inkPoint(155, 37) });
  expect(ink).toEqual([1, 1]);
});

test("pointercancel on the flat touch screen releases a press without activating it", async ({ page }) => {
  await openRoom(page);
  const canvas = page.getByTestId("flat-bottom");
  await canvas.evaluate((target) => target.addEventListener("pointerdown", (e) => {
    target.dataset.activePointer = String((e as PointerEvent).pointerId);
  }, { once: true }));
  const box = (await canvas.boundingBox())!;
  const exit = center(CHAT_EXIT);
  const clientX = box.x + exit.x * box.width / 256;
  const clientY = box.y + exit.y * box.height / 192;
  await page.mouse.move(clientX, clientY);
  await page.mouse.down();
  await canvas.evaluate((target, xy) => {
    target.dispatchEvent(new PointerEvent("pointercancel", {
      ...xy, bubbles: true, pointerId: Number(target.dataset.activePointer),
    }));
  }, { clientX, clientY });
  await page.mouse.up();
  const result = await page.evaluate(() => {
    const { app } = (window as any).__dualscreen.system;
    return { mode: app.mode, pressed: app.pressed };
  });
  expect(result).toEqual({ mode: "chat", pressed: null });
});

test("text key releases and keyboard blur preserve buttons held by another source", async ({ page }) => {
  await openRoom(page);
  const holdA = () => page.evaluate(() => (window as any).__dualscreen.system.button("A", true));
  const held = () => page.evaluate(() => [...(window as any).__dualscreen.system.heldButtons]);
  await holdA();
  await page.keyboard.press("x");
  expect(await held()).toEqual(["A"]);
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  expect(await held()).toEqual(["A"]);
});

test("game bindings leave PictureChat typing and D-pad arrows intact", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:controls", JSON.stringify({
    version: 1, keyboard: { A: "ArrowRight", RIGHT: "KeyK" },
  })));
  await openRoom(page);
  const state = () => page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    return { ink: system.app.composer.bitmap.px.some(Boolean), held: [...system.heldButtons] };
  });

  await openConsoleMenu(page);
  const chip = page.getByTestId("games-chip");
  await chip.click();
  await page.getByRole("button", { name: "Keybinds", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Keybinds" })).toBeFocused();
  await page.keyboard.press("k");
  expect(await state()).toEqual({ ink: false, held: [] });
  await page.getByRole("button", { name: "Back to game cards", exact: true }).press("Enter");
  await chip.click();

  await page.keyboard.press("k");
  expect(await state()).toEqual({ ink: true, held: [] });
  await page.keyboard.press("Backspace");
  expect(await state()).toEqual({ ink: false, held: [] });
  // Arrow keys move between menu keys while the menu is open; close it to reach the D-pad.
  await closeConsoleMenu(page);
  await page.keyboard.down("ArrowRight");
  expect(await state()).toEqual({ ink: false, held: ["RIGHT"] });
  await page.keyboard.up("ArrowRight");
  expect(await state()).toEqual({ ink: false, held: [] });
});

test("the live composer reserves the authoritative profile's name tag width", async ({ page }) => {
  await openRoom(page, "A");
  const state = () => page.evaluate(() => {
    const { system, getNet } = (window as any).__dualscreen;
    const c = system.app.composer;
    return { name: getNet().me.nickname, width: c.nameTagW, coveredInk: c.bitmap.px[20] };
  });
  const initial = await state();
  await page.evaluate((nameTagPoint) => {
    const { system, getNet } = (window as any).__dualscreen;
    system.touch({ phase: "down", ...nameTagPoint });
    system.touch({ phase: "up", ...nameTagPoint });
    getNet().ws.send(JSON.stringify({ t: "profile", nickname: "LongerName", color: 4 }));
  }, inkPoint(20, 0));
  await expect.poll(() => netState(page, "net.members[0].nickname")).toBe("LongerName");
  const current = await state();
  expect(current.name).toBe("LongerName");
  expect(current.width).toBeGreaterThan(initial.width);
  expect(current.coveredInk).toBe(0);
});

test("cursor repaints reuse the composer canvas and refresh it after ink changes", async ({ page }) => {
  // Isolate cursor updates on the bottom screen from room-entry motion on top.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openRoom(page);
  const updates = await page.evaluate(({ x, y }) => {
    const { system } = (window as any).__dualscreen;
    system.frame(0, 0);
    const originalCreate = CanvasRenderingContext2D.prototype.createImageData;
    const originalPut = CanvasRenderingContext2D.prototype.putImageData;
    let allocations = 0;
    let uploads = 0;
    let topPresents = 0;
    const unsubscribe = system.screens.top.onPresent(() => topPresents++);
    CanvasRenderingContext2D.prototype.createImageData = function (...args: [number, number]) {
      if (args[0] === 228 && args[1] === 80) allocations++;
      return originalCreate.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.putImageData = function (...args: [ImageData, number, number]) {
      if (args[0].width === 228 && args[0].height === 80) uploads++;
      return originalPut.apply(this, args);
    };
    try {
      for (let i = 1; i <= 60; i++) system.frame(0, i * 500);
      system.touch({ phase: "down", x, y });
      system.touch({ phase: "up", x, y });
      system.frame(0, 30_000);
      const pixel = Array.from(system.screens.bottom.ctx.getImageData(x, y, 1, 1).data);
      return { allocations, uploads, topPresents, pixel };
    } finally {
      unsubscribe();
      CanvasRenderingContext2D.prototype.createImageData = originalCreate;
      CanvasRenderingContext2D.prototype.putImageData = originalPut;
    }
  }, STROKE_START);
  expect(updates).toEqual({ allocations: 0, uploads: 1, topPresents: 0, pixel: [0, 0, 0, 255] });
});
