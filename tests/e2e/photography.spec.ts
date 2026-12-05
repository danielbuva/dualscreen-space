import { openConsoleMenu } from "./helpers";
import { expect, test, type Page } from "./test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const fixture = fileURLToPath(new URL("../fixtures/roms/dist/dual-screen-input.nds", import.meta.url));
const studioTimeout = 30_000;

async function start(page: Page, sharing: boolean) {
  await page.addInitScript((sharing) => {
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "3d",
      profile: { nickname: "Photo", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true } } }));
    Object.defineProperty(navigator, "canShare", { value: () => sharing, configurable: true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async ({ files }: ShareData) => {
      (window as any).sharedPhoto = { count: files?.length, type: files?.[0]?.type, size: files?.[0]?.size };
    } });
  }, sharing);
  await page.goto("/?s=PHOTOTEST");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
}

async function openPhoto(page: Page) {
  await openConsoleMenu(page);
  const launcher = page.getByRole("button", { name: "Accessories", exact: true });
  if (await launcher.getAttribute("aria-expanded") !== "true") await launcher.click();
  await page.getByRole("button", { name: "Photograph console" }).click();
  const dialog = page.getByRole("dialog", { name: "Console photography" });
  // The launcher imports the studio on demand before the modal can enable capture.
  await expect(dialog.getByRole("button", { name: "Take photo" }), "the photo studio is ready to capture")
    .toBeEnabled({ timeout: studioTimeout });
  return dialog;
}

test("compose a clean console photograph, save the chosen PNG and explicitly share it", async ({ page }) => {
  test.setTimeout(100_000);
  const optional: string[] = [];
  page.on("request", (req) => { if (req.url().includes("/PhotoPanel-")) optional.push(req.url()); });
  await start(page, true);
  expect(optional).toEqual([]);
  await page.evaluate(() => {
    const debug = (window as any).__dualscreen;
    debug.system.powerOn("picturechat"); debug.chatBefore = debug.app;
  });
  await page.waitForFunction(() => (window as any).__dualscreen.currentNet()?.status === "online");
  await page.evaluate(() => { const s = (window as any).__dualscreen.system; s.button("A", true); s.button("A", false); });
  await page.waitForFunction(() => (window as any).__dualscreen.currentNet()?.room === 0);
  const before = await page.evaluate(() => ({
    screens: (window as any).__dualscreen.projectScreens(),
    profile: localStorage.getItem("dualscreen:v1"), graphics: localStorage.getItem("dualscreen:graphics"),
  }));
  const dialog = await openPhoto(page);
  const preview = dialog.getByLabel("Photo composition");
  const image = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expect.poll(() => preview.evaluate((canvas: HTMLCanvasElement) => canvas.width > 300 &&
    canvas.getContext("2d")?.getImageData(0, 0, 1, 1).data[3] === 255), {
    timeout: studioTimeout, message: "the photo studio painted its first preview frame",
  }).toBe(true);
  const first = await image();
  await preview.focus(); await page.keyboard.press("ArrowRight"); await page.keyboard.press("+");
  await expect.poll(image).not.toBe(first);
  await dialog.getByRole("button", { name: "Reset camera" }).click();
  await dialog.getByRole("combobox", { name: "Lighting" }).selectOption("Moonlight");
  await expect.poll(image).not.toBe(first);
  await dialog.getByRole("combobox", { name: "Photo size" }).selectOption("3");
  await dialog.getByRole("button", { name: "Hide controls" }).click();
  await expect(dialog.getByRole("button", { name: "Take photo" })).toBeHidden();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Take photo" }).click();
  const downloaded = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save PNG" }).click();
  const output = await downloaded;
  const path = (await output.path())!;
  const bytes = await readFile(path);
  expect(bytes.subarray(1, 4).toString()).toBe("PNG"); expect(bytes.readUInt32BE(16)).toBe(1200); expect(bytes.readUInt32BE(20)).toBe(1200);
  await test.info().attach("console-photo", { path, contentType: "image/png" });
  expect(output.suggestedFilename()).toBe("dualscreen-space-console.png");
  expect(await page.evaluate(() => (window as any).sharedPhoto)).toBeUndefined();
  await dialog.getByRole("button", { name: "Share photo" }).click();
  expect(await page.evaluate(() => (window as any).sharedPhoto)).toEqual({ count: 1, type: "image/png", size: bytes.length });
  await dialog.getByRole("button", { name: "Exit photography" }).click();
  expect(await page.evaluate(() => {
    const debug = (window as any).__dualscreen;
    return [debug.chatBefore === debug.app, debug.currentNet().room, debug.system.lidOpen];
  })).toEqual([true, 0, true]);
  const after = await page.evaluate(() => ({
    screens: (window as any).__dualscreen.projectScreens(),
    profile: localStorage.getItem("dualscreen:v1"), graphics: localStorage.getItem("dualscreen:graphics"),
  }));
  expect(after.profile).toBe(before.profile);
  expect(after.graphics).toBe(before.graphics);
  for (const screen of ["top", "bottom"]) {
    for (let point = 0; point < 4; point++) {
      expect(after.screens[screen][point].x).toBeCloseTo(before.screens[screen][point].x, 0);
      expect(after.screens[screen][point].y).toBeCloseTo(before.screens[screen][point].y, 0);
    }
  }
  await expect(page.getByRole("button", { name: "Photograph console" })).toBeFocused();
});

test("a running cartridge survives photo capture with file sharing unavailable", async ({ page }) => {
  test.setTimeout(100_000);
  await start(page, false);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await page.getByTestId("games-file").setInputFiles(fixture);
  await page.getByTestId("games-insert").click();
  await page.waitForFunction(() => (window as any).__dualscreen.system.cartridge);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await page.evaluate(() => { const d = (window as any).__dualscreen; d.system.powerOn(); d.system.launch("game"); });
  await page.waitForFunction(() => (window as any).__dualscreen.app?.state?.phase === "running");
  await page.evaluate(() => { const d = (window as any).__dualscreen; d.gameBefore = d.app; d.cardBefore = d.system.cartridge; });
  const dialog = await openPhoto(page);
  await dialog.getByRole("button", { name: "Take photo" }).click();
  await expect(dialog.getByRole("button", { name: "Save PNG" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Share photo" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Exit photography" }).click();
  expect(await page.evaluate(() => {
    const d = (window as any).__dualscreen;
    return [d.app === d.gameBefore, d.system.cartridge === d.cardBefore, d.app.state.phase];
  })).toEqual([true, true, "running"]);
});
