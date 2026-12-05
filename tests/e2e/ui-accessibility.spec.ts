import { openConsoleMenu } from "./helpers";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat" } }));
  });
});

test("appearance radios use the arrow keys without operating the virtual D-pad", async ({ page }) => {
  await page.goto("/?s=A11Y234");
  await openConsoleMenu(page);
  const themeButton = page.getByRole("button", { name: "Theme", exact: true });
    if (await themeButton.getAttribute("aria-expanded") === "false") await themeButton.click();
  const group = page.getByRole("radiogroup", { name: "Appearance" });
  const system = group.getByRole("radio", { name: "System", exact: true });
  const dark = group.getByRole("radio", { name: "Dark", exact: true });
  await expect(system).toHaveAttribute("tabindex", "0");

  await page.evaluate(() => {
    const debug = (window as any).__dualscreen;
    debug.auditButtons = [];
    const previous = debug.system.button.bind(debug.system);
    debug.system.button = (...args: unknown[]) => { debug.auditButtons.push(args.slice(0, 2)); previous(...args); };
  });
  const events = () => page.evaluate(() => (window as any).__dualscreen.auditButtons);
  await system.press("ArrowLeft");
  await expect(dark).toBeFocused();
  await expect(dark).toBeChecked();
  await expect(system).toHaveAttribute("tabindex", "-1");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await events()).toEqual([]);

  await dark.evaluate((button) => button.blur());
  await page.keyboard.press("ArrowRight");
  expect(await events()).toEqual([["RIGHT", true], ["RIGHT", false]]);
});

test("dismissing a keyboard-opened invitation restores focus to its trigger", async ({ page }) => {
  await page.goto("/?s=A11Y234");
  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Invite a friend", exact: true });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Private room invitations" });
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("the feedback diagnostic preview can be reached and scrolled by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route("**/api/feedback/prepare", (route) => route.fulfill({ json: { available: true, challenge: "local-audit" } }));
  await page.goto("/?s=A11Y234");
  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Feedback", exact: true });
  await trigger.press("Enter");
  const panel = page.getByRole("dialog", { name: "Feedback" });
  await panel.getByRole("checkbox", { name: "Include diagnostics" }).press("Space");
  const preview = panel.getByRole("region", { name: "Diagnostic preview" });
  await expect(preview).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(preview).toBeFocused();
  await expect(preview).toHaveCSS("outline-width", "2px");
  await page.keyboard.press("PageDown");
  await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("PageUp");
  await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("compact Controls shows the full controller binding and keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.goto("/?s=A11Y234");
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").press("Enter");
  await page.getByRole("button", { name: "Keybinds", exact: true }).press("Enter");
  const panel = page.getByRole("dialog", { name: "Keybinds", exact: true });
  const body = panel.locator(".controls-body");
  await body.evaluate((el: HTMLElement) => {
    // Model a classic scrollbar gutter even on systems with overlay scrollbars.
    el.style.scrollbarWidth = "none";
    el.style.borderInlineEnd = "17px solid transparent";
  });
  const key = panel.getByRole("button", { name: /^Keyboard B,/ });
  await key.press("Enter");
  await expect(key).toBeFocused();
  await expect(key).toHaveText("Press a key…");
  await expect(key).toHaveCSS("outline-style", "solid");
  await expect(key).toHaveCSS("outline-color", await key.evaluate(el => getComputedStyle(el).color));
  await expect(key).toHaveCSS("outline-width", "2px");

  const select = panel.getByRole("combobox", { name: "Controller B", exact: true });
  const widths = await select.evaluate(el => {
    // Measure all option text plus this engine's native arrow and padding.
    const intrinsic = el.cloneNode(true) as HTMLSelectElement;
    intrinsic.style.position = "absolute";
    intrinsic.style.width = "max-content";
    el.after(intrinsic);
    const required = intrinsic.getBoundingClientRect().width;
    intrinsic.remove();
    return { actual: el.getBoundingClientRect().width, required };
  });
  expect(widths.actual).toBeGreaterThanOrEqual(widths.required);
  expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("short Controls keeps rebind feedback and every focused binding exposed", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.goto("/?s=A11Y234");
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").press("Enter");
  const trigger = page.getByRole("button", { name: "Keybinds", exact: true });
  await trigger.press("Enter");
  const panel = page.getByRole("dialog", { name: "Keybinds", exact: true });
  const heading = panel.getByRole("heading", { name: "Keybinds" });
  const back = panel.getByRole("button", { name: "Back to game cards" });
  const controls = panel.locator("button, input, select");
  const viewport = panel.locator(".controls-body");
  const status = panel.getByRole("status");
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

  const exposed = async (locator: typeof status) => {
    await expect.poll(() => locator.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const bounds = el.matches("[role=status], .controls-body") ? el.closest("dialog") : el.closest(".controls-body, dialog");
      const container = bounds!.getBoundingClientRect();
      return el.contains(hit) && rect.top >= container.top && rect.bottom <= container.bottom;
    })).toBe(true);
  };
  const checkStatus = async (text: string) => {
    await expect(status).toHaveText(text);
    await exposed(status);
  };
  await expect(heading).toBeFocused();
  await expect(controls).toHaveCount(28);
  for (let i = 0; i < 28; i++) {
    await page.keyboard.press(tab);
    if (i === 1 && await viewport.evaluate(el => el === document.activeElement)) {
      // Firefox can focus the native scroll viewport before it enters its controls.
      await exposed(viewport);
      await expect(viewport).toHaveCSS("outline-style", "solid");
      await expect(viewport).toHaveCSS("outline-width", "2px");
      await page.keyboard.press("PageDown");
      await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      await page.keyboard.press("PageUp");
      await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBe(0);
      await expect(viewport).toBeFocused();
      await page.keyboard.press(tab);
    }
    const control = controls.nth(i);
    await expect(control).toBeFocused();
    await exposed(control);
    if (await control.getAttribute("aria-label") !== "Keyboard A, X") continue;

    await page.keyboard.press("Enter");
    await checkStatus("Press a key for A, or Escape to cancel.");
    await exposed(control);
    await page.keyboard.press("j");
    await expect(control).toHaveAccessibleName("Keyboard A, J");
    await expect(control).toBeFocused();
    await checkStatus("A now uses J.");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(control).toBeFocused();
    await checkStatus("Key change canceled.");
  }
  await expect(controls.last()).toHaveText("Reset to defaults");
  await exposed(back);
  await checkStatus("Key change canceled.");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("keyboard focus can reach the Flat pads with Games open", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await page.goto("/?s=A11Y234");
  await openConsoleMenu(page);
  await page.getByTestId("power-on").press("Enter");
  await openConsoleMenu(page);
  const games = page.getByTestId("games-chip");
  await games.press("Enter");
  const cards = page.getByRole("dialog", { name: "Your game cards", exact: true });
  await expect(cards.getByTestId("games-import")).toBeVisible();
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const focusedPad = page.locator(".flat-controls .pad:focus-visible");
  for (let i = 0; i < 64 && !await focusedPad.count(); i++) await page.keyboard.press(tab);
  await expect(focusedPad).toBeFocused();
  await expect.poll(() => focusedPad.evaluate(pad => {
    const { x, y, width, height } = pad.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === pad;
  })).toBe(true);
});

test.describe("short landscape viewport", () => {
  test.use({ viewport: { width: 568, height: 280 }, hasTouch: true });

  test("the game controls heading and Back stay visible and reachable", async ({ page }) => {
    await page.goto("/?s=A11Y234");
    await openConsoleMenu(page);
    await page.getByTestId("games-chip").tap();
    const cards = page.getByRole("dialog", { name: "Your game cards" });
    const trigger = cards.getByRole("button", { name: "Keybinds", exact: true });
    await trigger.tap();
    const controls = page.getByRole("dialog", { name: "Keybinds", exact: true });
    await expect(controls.getByRole("heading", { name: "Keybinds" })).toBeFocused();
    expect((await controls.boundingBox())!.y).toBeGreaterThanOrEqual(8);

    const back = controls.getByRole("button", { name: "Back to game cards" });
    const { x, y, width, height } = (await back.boundingBox())!;
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await expect(controls).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});

test.describe("short touch viewport", () => {
  test.use({ viewport: { width: 320, height: 256 }, hasTouch: true });

  test("Controls accepts a binding tap and keeps Back reachable", async ({ page }) => {
    await page.goto("/?s=A11Y234");
    await openConsoleMenu(page);
    await page.getByTestId("games-chip").tap();
    const trigger = page.getByRole("button", { name: "Keybinds", exact: true });
    await trigger.tap();
    const panel = page.getByRole("dialog", { name: "Keybinds", exact: true });
    const binding = panel.getByRole("button", { name: /^Keyboard Up,/ });
    const back = panel.getByRole("button", { name: "Back to game cards" });
    const tapCenter = async (control: typeof binding) => {
      const { x, y, width, height } = (await control.boundingBox())!;
      await page.touchscreen.tap(x + width / 2, y + height / 2);
    };
    await expect(panel.getByRole("heading", { name: "Keybinds" })).toBeFocused();
    await binding.scrollIntoViewIfNeeded();
    await tapCenter(binding);
    await expect(binding).toBeFocused();
    await expect(binding).toHaveAttribute("aria-pressed", "true");
    await expect(panel.getByRole("status")).toHaveText("Press a key for Up, or Escape to cancel.");
    await tapCenter(back);
    await expect(panel).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});

test("keyboard and controller remapping are available directly from the console menu", async ({ page }) => {
  await page.goto("/");
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Keybinds", exact: true }).click();
  const panel = page.getByRole("region", { name: "Keybinds" });
  const key = panel.getByRole("button", { name: /^Keyboard A,/ });
  await key.press("Enter");
  await expect(key).toHaveText("Press a key…");
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("status")).toHaveText("Key change canceled.");
  await key.press("Enter");
  await page.keyboard.press("j");
  await expect(key).toHaveAccessibleName("Keyboard A, J");
  const controller = panel.getByRole("combobox", { name: "Controller A", exact: true });
  await controller.selectOption("3");
  await expect(panel.getByRole("status")).toContainText("A now uses");
  await page.reload();
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Keybinds", exact: true }).click();
  await expect(key).toHaveAccessibleName("Keyboard A, J");
  await expect(controller).toHaveValue("3");
});
