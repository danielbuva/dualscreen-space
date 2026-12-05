import { expect, test, type Page } from "./test";
import { openConsoleMenu, tap } from "./helpers";
import type { System } from "../../client/src/os/System";
import type { Button, TouchEvent } from "../../client/src/os/types";
import type { ConsoleModel } from "../../client/src/store/profile";

async function openFlat(page: Page, model: ConsoleModel = "lite") {
  await page.addInitScript((model) => {
    if (localStorage.getItem("dualscreen:v1")) return;
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: {
      view: "flat", hardware: { model },
      profile: { nickname: "Tester", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true },
    }, version: 4 }));
  }, model);
  await page.goto("/?s=FLATTEST");
  await expect(page.getByRole("main", { name: "Flat console" })).toBeVisible();
}

async function startProbe(page: Page) {
  await page.evaluate(() => {
    const { system }: { system: System } = (window as any).__dualscreen;
    const buttons: [Button, boolean][] = [];
    const touches: TouchEvent[] = [];
    system.register("input-probe", () => ({
      id: "input-probe", buttons, touches,
      start() {}, stop() {}, frame: () => false,
      button(button, down) { buttons.push([button, down]); },
      touch(event) { touches.push(event); },
    }));
    system.launch("input-probe");
  });
}

const readButtons = (page: Page) => page.evaluate(() => (window as any).__dualscreen.app.buttons);
const readConsole = (page: Page) => page.evaluate(() => {
  const { system }: { system: System } = (window as any).__dualscreen;
  return { power: system.power, lid: system.lidOpen, app: system.activeAppId, brightness: system.brightness };
});
const trigger = (page: Page) => page.getByRole("button", { name: "System controls", exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "System controls" });

test("the Flat power prompt stays fully visible without reduced motion", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await openFlat(page);
  await openConsoleMenu(page);
  const power = page.getByRole("button", { name: "Power on", exact: true });
  await expect(power).toHaveCSS("animation-name", "none");
  await expect(power).toHaveCSS("opacity", "1");
  await power.press("Enter");
  await expect(power).toHaveCount(0);
});

test("named Flat buttons work with keyboard holds and focus loss", async ({ page }) => {
  await openFlat(page);
  await openConsoleMenu(page);
  await page.getByTestId("power-on").press("Enter");
  await expect(page.getByTestId("power-on")).toHaveCount(0);
  await startProbe(page);

  const screens = page.getByRole("group", { name: "Console screens" });
  await expect(screens.getByRole("img", { name: "Top screen" })).toBeVisible();
  await expect(screens.getByRole("img", { name: "Bottom touch screen" })).toBeVisible();
  const pad = page.getByRole("group", { name: "Console buttons" });
  const a = pad.getByRole("button", { name: "A", exact: true });
  await a.focus();
  await page.keyboard.down("Enter");
  await expect(a).toHaveCSS("outline-width", "2px");
  expect(await readButtons(page)).toEqual([["A", true]]);
  await page.keyboard.up("Enter");

  const left = pad.getByRole("group", { name: "Directional pad" }).getByRole("button", { name: "Left" });
  await left.focus();
  await page.keyboard.down("Space");
  await page.keyboard.press("Tab");
  await expect(left).not.toBeFocused();
  await page.keyboard.up("Space");
  expect(await readButtons(page)).toEqual([["A", true], ["A", false], ["LEFT", true], ["LEFT", false]]);

  await pad.getByRole("button", { name: "L shoulder" }).press("Space");
  // A screen reader may issue a synthetic click without a key or pointer press.
  await pad.getByRole("button", { name: "R shoulder" }).dispatchEvent("click", { detail: 0 });
  await expect.poll(() => readButtons(page)).toEqual([
    ["A", true], ["A", false], ["LEFT", true], ["LEFT", false], ["L", true], ["L", false], ["R", true], ["R", false],
  ]);
});

test("the extra dim DSi setting persists while DS Lite retains four backlight steps", async ({ page }) => {
  await openFlat(page, "dsi");
  await trigger(page).press("Enter");
  const brightness = dialog(page).getByRole("slider", { name: "Screen brightness" });
  await brightness.press("Home");
  await expect(brightness).toHaveValue("1");
  await page.reload();
  await openConsoleMenu(page);
  await page.getByTestId("power-on").press("Space");
  await startProbe(page);
  for (const [model, levels] of [["dsi", 5], ["lite", 4], ["dsixl", 5]] as const) {
    await openConsoleMenu(page);
    await page.getByTestId(`console-model-${model}`).click();
    await expect(page.getByTestId("flat-bottom")).toHaveCSS("filter", levels === 5 ? "brightness(0.25)" : "brightness(0.42)");
    await trigger(page).press("Enter");
    await expect(brightness).toHaveAttribute("aria-valuetext", `Level 1 of ${levels}`);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("dualscreen:v1")!).state.settings.brightness)).toBe(-1);
    await page.keyboard.press("Escape");
  }
});

test("original DS display light toggles from the firmware and Flat controls without changing the shared step", async ({ page }) => {
  await openFlat(page, "phat");
  const bootMenu = () => page.evaluate(() => (window as any).__dualscreen.system.powerOn("menu"));
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("dualscreen:v1")!).state.settings);
  const light = dialog(page).getByRole("checkbox", { name: "Display light" });
  const lcd = page.getByTestId("flat-bottom");
  await bootMenu();
  await trigger(page).press("Enter");
  await expect(light).toBeChecked();
  await page.keyboard.press("Escape");
  await tap(page, 19, 178); // Display Light ON/OFF on the original firmware menu.
  await expect(lcd).toHaveCSS("filter", "brightness(0.42)");
  await expect(page.getByTestId("flat-top")).toHaveCSS("filter", "brightness(0.42)");
  expect(await stored()).toMatchObject({ originalDisplayLight: false, brightness: 3 });
  await page.keyboard.press("KeyX"); // A activates the selected firmware light control again.
  await expect(lcd).toHaveCSS("filter", "none");

  await trigger(page).press("Enter");
  await light.press("Space");
  await expect(light).not.toBeChecked();
  await page.reload();
  await bootMenu();
  await expect(lcd).toHaveCSS("filter", "brightness(0.42)");
  await openConsoleMenu(page);
  await page.getByTestId("console-model-lite").click();
  await expect(lcd).toHaveCSS("filter", "none");
  await trigger(page).press("Enter");
  const slider = dialog(page).getByRole("slider", { name: "Screen brightness" });
  await slider.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", "Level 3 of 4");
  await page.keyboard.press("Escape");
  await openConsoleMenu(page);
  await page.getByTestId("console-model-phat").click();
  await expect(lcd).toHaveCSS("filter", "brightness(0.42)");
  await trigger(page).press("Enter");
  await expect(light).not.toBeChecked();
  await light.press("Space");
  expect(await stored()).toMatchObject({ originalDisplayLight: true, brightness: 2 });
});

test("keyboard system controls adjust audio and both LCDs, sleep, reset and power off", async ({ page }) => {
  await openFlat(page, "dsi");
  await openConsoleMenu(page);
  await page.getByTestId("power-on").press("Space");
  await startProbe(page);
  await trigger(page).press("Enter");
  const panel = dialog(page);
  await expect(panel).toBeVisible();

  const volume = panel.getByRole("slider", { name: "Volume" });
  await volume.press("ArrowRight");
  await expect(volume).toHaveValue("51");
  await expect(volume).toHaveAttribute("aria-valuetext", "51%");
  const brightness = panel.getByRole("slider", { name: "Screen brightness" });
  await brightness.press("ArrowLeft");
  await expect(brightness).toHaveAttribute("aria-valuetext", "Level 4 of 5");
  expect(await readConsole(page)).toMatchObject({ brightness: 3 });
  for (const lcd of ["flat-top", "flat-bottom"]) {
    await expect(page.getByTestId(lcd)).toHaveCSS("filter", "brightness(0.8)");
  }

  await panel.getByRole("button", { name: "Close lid" }).press("Enter");
  expect(await readConsole(page)).toMatchObject({ power: "sleep", lid: false, app: "input-probe" });
  await expect(page.getByTestId("flat-bottom")).toHaveCSS("filter", "brightness(0)");
  await panel.getByRole("button", { name: "Open lid" }).press("Space");
  expect(await readConsole(page)).toMatchObject({ power: "on", lid: true, app: "input-probe" });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger(page)).toBeFocused();

  await trigger(page).press("Enter");
  await expect(panel.getByRole("slider", { name: "Volume" })).toHaveValue("51");
  await panel.getByRole("button", { name: "Return to system menu" }).press("Enter");
  await expect.poll(() => readConsole(page)).toMatchObject({ power: "on", app: "menu" });
  await trigger(page).press("Enter");
  await panel.getByRole("button", { name: "Power off" }).press("Enter");
  await expect(trigger(page)).toBeFocused();
  await expect(page.getByTestId("power-on")).toBeAttached();
});

test("joining a private invitation wakes a sleeping Flat console", async ({ page }) => {
  await openFlat(page);
  await openConsoleMenu(page);
  await page.getByTestId("power-on").press("Enter");
  await trigger(page).press("Enter");
  await dialog(page).getByRole("button", { name: "Close lid" }).press("Enter");
  expect(await readConsole(page)).toMatchObject({ power: "sleep", lid: false });
  await page.keyboard.press("Escape");

  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Invite a friend" }).press("Enter");
  const code = "JOIN" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const field = page.getByLabel("Enter a room code");
  await field.fill(`${code}:B`);
  await field.press("Enter");
  await expect(page.getByTestId("people-chip")).toHaveText("Room B · 1/16");
  expect(await readConsole(page)).toMatchObject({ power: "on", lid: true, app: "picturechat" });
});

test.describe("small Flat viewport with touch", () => {
  test.use({ hasTouch: true });

  test("Flat screens and System remain reachable in a short narrow viewport", async ({ page, browserName }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openFlat(page);
    const shell = page.locator("#root");
    const system = trigger(page);
    const panel = dialog(page);
    const close = panel.getByRole("button", { name: "Close system controls" });
    const top = page.getByTestId("flat-top");
    const bottom = page.getByTestId("flat-bottom");
    // Reproduce the width consumed by a classic scrollbar on browsers with overlay scrollbars.
    await shell.evaluate((element) => { element.style.borderInlineEnd = "17px solid transparent"; });
    const pad = page.getByRole("group", { name: "Console buttons" });
    const padBox = (await pad.boundingBox())!;
    expect(padBox.x).toBeGreaterThanOrEqual(5);
    expect(padBox.x + padBox.width).toBeLessThanOrEqual(await shell.evaluate((element) => element.clientWidth - 5));
    const hitCenter = () => system.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) === button;
    });
    const scrollTop = () => shell.evaluate((element) => element.scrollTop);
    expect(await shell.evaluate((element) => element.scrollWidth)).toBe(await shell.evaluate((element) => element.clientWidth));
    await expect(top).toBeVisible();
    await expect(bottom).toBeVisible();
    await expect(top).toHaveCSS("touch-action", "pan-y");
    await expect(bottom).toHaveCSS("touch-action", "none");

    // On macOS, Option+Tab includes native buttons in WebKit's sequential navigation.
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    for (let i = 0; i < 20 && !await system.evaluate((button) => button === document.activeElement); i++) {
      await page.keyboard.press(tab);
    }
    await expect(system).toBeFocused();
    await expect(system).toHaveCSS("outline-width", "2px");
    await expect.poll(hitCenter).toBe(true);
    await page.keyboard.press("Enter");
    await expect(close).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel).toHaveCount(0);
    await expect(system).toBeFocused();
    await expect.poll(hitCenter).toBe(true);

    await page.mouse.move(160, 130);
    await page.mouse.wheel(0, -600);
    await expect.poll(scrollTop).toBe(0);
    await page.mouse.wheel(0, 600);
    await expect.poll(scrollTop).toBeGreaterThan(0);
    await expect.poll(hitCenter).toBe(true);
    const { x, y, width, height } = (await system.boundingBox())!;
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await expect(close).toBeVisible();
    await close.tap();
    await expect(system).toBeFocused();

    await openConsoleMenu(page);
    await page.getByTestId("power-on").tap();
    await startProbe(page);
    await bottom.scrollIntoViewIfNeeded();
    const screen = (await bottom.boundingBox())!;
    await page.touchscreen.tap(screen.x + screen.width / 2, screen.y + screen.height / 2);
    const touches: TouchEvent[] = await page.evaluate(() => (window as any).__dualscreen.app.touches);
    expect(touches.map(({ phase }) => phase)).toEqual(["down", "up"]);
    expect(touches[0].x).toBeCloseTo(128, -1);
    expect(touches[0].y).toBeCloseTo(96, -1);
  });

  test("buttons, touch screen and the dark system dialog fit on a narrow phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await openFlat(page);
    await openConsoleMenu(page);
    const power = page.getByTestId("power-on");
    await expect(power).toHaveCSS("animation-name", "none");
    await power.tap();
    await startProbe(page);

    const pad = page.getByRole("group", { name: "Console buttons" });
    const right = pad.getByRole("button", { name: "R shoulder" });
    const buttons = await pad.getByRole("button").all();
    for (const button of buttons) {
      await expect(button).toBeInViewport({ ratio: 1 });
      const { width, height } = (await button.boundingBox())!;
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(24);
    }
    await expect(right).toHaveCSS("border-top-color", "rgb(133, 129, 122)");
    await right.tap();
    expect(await readButtons(page)).toEqual([["R", true], ["R", false]]);

    const lcd = page.getByTestId("flat-bottom");
    const box = (await lcd.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    const touches: TouchEvent[] = await page.evaluate(() => (window as any).__dualscreen.app.touches);
    expect(touches.map(({ phase }) => phase)).toEqual(["down", "up"]);
    expect(touches[0].x).toBeCloseTo(128, -1);
    expect(touches[0].y).toBeCloseTo(96, -1);

    await trigger(page).tap();
    await expect(dialog(page)).toBeInViewport({ ratio: 1 });
    await expect(dialog(page)).toHaveCSS("background-color", "rgb(36, 36, 40)");
    await dialog(page).getByRole("button", { name: "Close system controls" }).tap();
    await expect(trigger(page)).toBeFocused();
  });
});

test("system controls can be opened for the first time during offline use", async ({ page, context }) => {
  await openFlat(page);
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await trigger(page).press("Enter");
  await expect(dialog(page).getByRole("slider", { name: "Volume" })).toBeVisible();
});

test("the firmware brightness editor follows the rocker and exits on a DS Lite swap", async ({ page }) => {
  await openFlat(page, "dsi");
  await page.evaluate(() => (window as any).__dualscreen.system.powerOn("settings"));
  await tap(page, 110, 140); // Brightness
  await tap(page, 105, 20); // Stage the lowest level without saving.
  await page.keyboard.down("ShiftRight");
  expect(await page.evaluate(() => (window as any).__dualscreen.system.adjustBrightnessWithSelect(-1))).toBe(true);
  await page.keyboard.up("ShiftRight");
  await tap(page, 215, 176); // OK keeps the newer rocker level.
  expect(await readConsole(page)).toMatchObject({ brightness: 3 });

  await tap(page, 110, 140);
  await tap(page, 105, 145); // Stage the DSi-only fifth level.
  await openConsoleMenu(page);
  await page.getByTestId("console-model-lite").click();
  await tap(page, 65, 75); // User on the DS Lite settings root
  expect(await page.evaluate(() => (window as any).__dualscreen.app.page)).toBe("user");
  expect(await readConsole(page)).toMatchObject({ brightness: 2 });
});
