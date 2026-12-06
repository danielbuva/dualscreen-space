import { expect, test, type Locator, type Page } from "./test";
import { fileURLToPath } from "node:url";
import { INK_AREA, roomRect } from "../../client/src/apps/picturechat/layout";
import { center, closeConsoleMenu, collectMessages, messages, netState, openConsoleMenu, stroke, tap } from "./helpers";

const rom = fileURLToPath(new URL("../fixtures/roms/dist/dual-screen-input.nds", import.meta.url));

async function setup(page: Page, compact = false) {
  await page.addInitScript((compact) => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: {
      view: compact ? "3d" : "flat", profile: { nickname: "Tester", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true },
    } }));
    // Right stick click belongs to the user's A mapping. Left stick click is the next spare.
    localStorage.setItem("dualscreen:controls", JSON.stringify({ version: 1, gamepad: { A: compact ? 1 : 11 } }));
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
    const pad = { connected: false, id: "", buttons: Array.from({ length: compact ? 6 : 17 }, () => ({ pressed: false })), axes: [0, 0, 0, 0] };
    (window as any).testPad = pad;
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => pad.connected ? [pad] : [] });
  }, compact);
  await page.goto("/?s=PADPAGE");
  await expect(page.getByTestId("side-menu-toggle")).toBeVisible();
}

async function setPressed(page: Page, button: number, pressed: boolean) {
  await page.evaluate(async ({ button, pressed }) => {
    (window as any).testPad.buttons[button].pressed = pressed;
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  }, { button, pressed });
}

async function press(page: Page, button: number) {
  await setPressed(page, button, true);
  await setPressed(page, button, false);
}

async function focusWithPad(page: Page, target: Locator) {
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate(el => el === document.activeElement)) return;
    await press(page, 13);
  }
  await expect(target).toBeFocused();
}

async function powerOn(page: Page) {
  await page.evaluate(() => { (window as any).testPad.connected = true; });
  await expect(page.getByTestId("side-menu-toggle")).toBeFocused();
  await expect(page.locator(".controller-hint")).toContainText("Left stick click");
  await press(page, 11);
  await focusWithPad(page, page.getByTestId("power-on"));
  await setPressed(page, 11, true);
  await expect(page.getByTestId("power-on")).toHaveCount(0);
  await expect.poll(() => held(page)).toEqual([]);
  await setPressed(page, 11, false);
}

function held(page: Page) {
  return page.evaluate(() => Array.from((window as any).__dualscreen.system.heldButtons).sort());
}

test("controller powers on, adjusts a native dialog, restores focus and preserves keyboard activation", async ({ page, context, request }) => {
  await setup(page);
  expect(await page.evaluate(() => performance.getEntriesByType("resource").some(r => r.name.includes("/controllerPage-")))).toBe(false);
  await powerOn(page);
  await press(page, 10);
  const system = page.getByRole("button", { name: "System controls", exact: true });
  await focusWithPad(page, system);
  await press(page, 11);
  const dialog = page.getByRole("dialog", { name: "System controls" });
  const volume = dialog.getByRole("slider", { name: /Volume/ });
  await expect(dialog).toBeVisible();
  await focusWithPad(page, volume);
  const before = Number(await volume.inputValue());
  const direction = before === 0 ? 1 : -1;
  await press(page, direction === -1 ? 14 : 15);
  await expect(volume).toHaveAttribute("aria-valuetext", `${before + direction}%`);
  await press(page, 0);
  await expect(dialog).toHaveCount(0);
  await expect(system).toBeFocused();
  await press(page, 0);
  await expect(page.locator("html")).not.toHaveAttribute("data-controller-navigation", "");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  // Safari's native Tab stop sequence depends on its keyboard navigation preference.
  await volume.focus();
  const keyboardValue = Number(await volume.inputValue());
  await page.keyboard.press("ArrowRight");
  await expect(volume).toHaveAttribute("aria-valuetext", `${keyboardValue + 1}%`);
  await page.keyboard.press("Escape");
  await expect(system).toBeFocused();

  // Even this first, uncontrolled document must prepare the lazy modules for an offline reload.
  const worker = await (await request.get("/service-worker.js")).text();
  const release = worker.match(/^const RELEASE = (.*);$/m)?.[1];
  if (!release) throw new Error("Missing offline release");
  const expected = JSON.parse(release).controller as string[];
  await expect.poll(() => page.evaluate(async files => {
    const names = (await caches.keys()).filter(key => key.startsWith("dualscreen:offline:"));
    const assets = (await Promise.all(names.map(async name => (await caches.open(name)).keys()))).flat();
    const cached = new Set(assets.map(r => new URL(r.url).pathname));
    return files.filter(file => !cached.has("/" + file));
  }, expected)).toEqual([]);
  await context.setOffline(true);
  await page.reload();
  await powerOn(page);
});

test("opening page controls cancels a held PictureChat Select without clearing the draft", async ({ page }) => {
  await setup(page);
  await powerOn(page);
  await page.evaluate(() => (window as any).__dualscreen.system.launch("picturechat"));
  const { x: roomX, y: roomY } = center(roomRect(0));
  await tap(page, roomX, roomY);
  await expect.poll(() => netState(page, "net.room")).toBe(0);

  const inkCount = () => page.evaluate(() => {
    const { px } = (window as any).__dualscreen.system.app.composer.bitmap;
    return px.reduce((count: number, ink: number) => count + Number(ink !== 0), 0);
  });
  await collectMessages(page);
  await stroke(page, [[INK_AREA.x + 60, INK_AREA.y + 30], [INK_AREA.x + 75, INK_AREA.y + 35]]);
  const sent = await inkCount();
  expect(sent).toBeGreaterThan(0);
  await press(page, 9);
  await expect.poll(async () => (await messages(page)).length).toBe(1);

  await stroke(page, [[INK_AREA.x + 60, INK_AREA.y + 30], [INK_AREA.x + 100, INK_AREA.y + 39]]);
  const before = await inkCount();
  expect(before).toBeGreaterThan(sent);

  // Holding Select for 500 ms clears the draft by design. Press Select, wait for the console to
  // register it, then open page controls in one browser task: separate Playwright round trips can
  // add up past 500 ms on a loaded CI machine.
  expect(await page.evaluate(async () => {
    const pad = (window as any).testPad;
    const system = (window as any).__dualscreen.system;
    const frame = () => new Promise(requestAnimationFrame);
    pad.buttons[8].pressed = true;
    for (let i = 0; i < 60 && !Array.from(system.heldButtons).includes("SELECT"); i++) await frame();
    const registered = Array.from(system.heldButtons).includes("SELECT");
    pad.buttons[10].pressed = true;
    for (let i = 0; i < 3; i++) await frame();
    pad.buttons[10].pressed = false;
    for (let i = 0; i < 3; i++) await frame();
    return registered;
  })).toBe(true);
  await expect.poll(() => held(page)).not.toContain("SELECT");
  expect(await inkCount()).toBe(before);
  await page.waitForTimeout(550);
  await setPressed(page, 8, false);
  await expect(page.locator("html")).toHaveAttribute("data-controller-navigation", "");
  expect(await inkCount()).toBe(before);
});

test("page controls isolate a running homebrew game and preserve independently held keys", async ({ page }) => {
  await setup(page);
  await powerOn(page);
  await page.evaluate(() => (window as any).__dualscreen.system.launch("menu"));
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await page.getByTestId("games-file").setInputFiles(rom);
  await page.getByTestId("games-insert").click();
  await page.getByTestId("games-chip").click();
  await closeConsoleMenu(page);
  await page.evaluate(() => {
    const s = (window as any).__dualscreen.system;
    for (const phase of ["down", "up"]) s.touch({ phase, x: 128, y: 30 });
  });
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.state?.phase), { timeout: 20_000 }).toBe("running");
  await setPressed(page, 11, true);
  await expect.poll(() => held(page)).toEqual(["A"]);
  await page.keyboard.down("q");
  await setPressed(page, 10, true);
  await expect.poll(() => held(page)).toEqual(["L"]);
  await setPressed(page, 11, false);
  await setPressed(page, 10, false);
  await expect(page.getByTestId("side-menu-toggle")).toBeFocused();
  await press(page, 11);
  const games = page.getByTestId("games-chip");
  await focusWithPad(page, games);
  await press(page, 11);
  const dialog = page.getByRole("dialog", { name: /Game cards/i });
  await expect(dialog).toBeVisible();
  await expect.poll(() => held(page)).toEqual(["L"]);
  await press(page, 0);
  await expect(dialog).toHaveCount(0);
  await setPressed(page, 0, true);
  await expect.poll(() => held(page)).toEqual(["L"]);
  await setPressed(page, 0, false);
  await setPressed(page, 0, true);
  await expect.poll(() => held(page)).toEqual(["B", "L"]);
  await page.evaluate(() => { (window as any).testPad.connected = false; });
  await expect.poll(() => held(page)).toEqual(["L"]);
  await page.keyboard.up("q");
  await expect.poll(() => held(page)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__dualscreen.app?.state?.phase)).toBe("running");
});

test("a controller with no spare button reaches the 3D HUD using the right stick", async ({ page }) => {
  test.setTimeout(90_000);
  await setup(page, true);
  const lock = page.getByRole("button", { name: "Lock camera", exact: true });
  await expect(lock).toBeVisible();
  // The HUD can paint before the 3D frame loop starts polling controllers.
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => { (window as any).testPad.connected = true; });
  await expect(page.locator(".controller-hint")).toContainText("Hold the right stick up");
  const menu = page.getByTestId("side-menu-toggle");
  const direction = async (axis: number, value: number) => {
    await page.evaluate(async ({ axis, value }) => {
      const pad = (window as any).testPad;
      pad.axes[axis] = value;
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    }, { axis, value });
  };
  await expect(menu).toBeFocused();
  await press(page, 1);
  await focusWithPad(page, page.getByTestId("power-on"));
  await press(page, 1);
  await expect(page.getByTestId("power-on")).toHaveCount(0);
  await expect(page.locator(".controller-hint")).toHaveCount(0);
  await direction(3, -1);
  await expect(page.locator(".controller-hint")).toContainText("Up/down moves");
  await expect(menu).toBeFocused();
  await direction(3, 0);
  await expect(page.locator("html")).toHaveAttribute("data-controller-navigation", "");
  for (let i = 0; i < 3; i++) {
    await direction(1, -1);
    await direction(1, 0);
  }
  await expect(lock).toBeFocused();
  await press(page, 1);
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await press(page, 0);
  await expect(page.locator("html")).not.toHaveAttribute("data-controller-navigation", "");
});
