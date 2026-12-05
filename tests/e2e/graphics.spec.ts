import { openConsoleMenu, revealSessionCode } from "./helpers";
import { expect, test } from "@playwright/test";

test("fresh Auto uses a Low 3D console on the Chromium software renderer", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "The Chromium project explicitly selects ANGLE SwiftShader.");
  await page.goto("/");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
  const adapter = await page.locator(".stage canvas").evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext("webgl2")!;
    const debug = gl.getExtension("WEBGL_debug_renderer_info")!;
    return { name: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL), antialias: gl.getContextAttributes()?.antialias };
  });
  expect(adapter.name).toMatch(/SwiftShader/i);
  expect(adapter.antialias).toBe(false);
  expect(await page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    return { model: system.displayedModel, lidOpen: system.lidOpen };
  })).toEqual({ model: "phat", lidOpen: false });
  await expect(page.getByRole("button", { name: "Open lid", exact: true })).toBeVisible();
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Graphics", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Graphics" });
  await expect(dialog.getByRole("status").filter({ hasText: "Auto is using Low." })).toBeVisible();

  await expect(dialog.getByRole("combobox", { name: "Model detail" })).toHaveValue("");
  await expect(dialog.getByRole("combobox", { name: "Model detail" }).locator("option:checked")).toContainText("Low");
  await expect(dialog.getByRole("combobox", { name: "Shadows" }).locator("option:checked")).toContainText("Off");
  expect(await page.evaluate(() => localStorage.getItem("dualscreen:graphics"))).toBeNull();
});


test("Low loads only its small console and reopens offline with the same settings", async ({ page, context }) => {
  test.setTimeout(100_000);
  await page.addInitScript(() => {
    if (!localStorage.getItem("dualscreen:graphics")) localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
  });
  const finals: string[] = [];
  context.on("request", (request) => {
    if (/\/console-(lite|phat|dsi|dsixl)-\w+\.meshbin$/.test(request.url())) finals.push(request.url());
  });
  await page.goto("/?s=GRAPHICS");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
  await openConsoleMenu(page);
  await page.getByRole("group", { name: "Console model" }).locator('button[aria-pressed="true"]').focus();
  await page.getByRole("button", { name: "Graphics", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Graphics" });
  await expect(dialog.getByRole("combobox", { name: "Preset", exact: true })).toHaveValue("low");

  await dialog.getByRole("combobox", { name: "Shadows", exact: true }).selectOption("contact");
  await expect(dialog.getByRole("checkbox", { name: "Even lighting" })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "Even lighting" }).check();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith("dualscreen:offline:"));
    return name ? (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname) : [];
  }), { timeout: 20_000 }).toEqual(expect.arrayContaining([expect.stringMatching(/console-preview-phat-\w+\.meshbin$/), expect.stringMatching(/GraphicsSettings-.*\.js$/)]));
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Graphics", exact: true }).click();

  await expect(dialog.getByRole("combobox", { name: "Shadows", exact: true })).toHaveValue("contact");
  await expect(dialog.getByRole("checkbox", { name: "Even lighting" })).toBeChecked();
  expect(finals).toEqual([]);
});

test("switching presets keeps the powered console and session", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?s=GRAPHICS");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
  await page.getByRole("button", { name: "Open lid", exact: true }).click();
  await page.waitForFunction(() => (window as any).__dualscreen.system.lidOpen);
  await openConsoleMenu(page);
  await page.getByTestId("power-on").click();
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Graphics", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Graphics" });
  const preset = dialog.getByRole("combobox", { name: "Preset", exact: true });
  await expect(preset).toHaveValue("auto");
  await preset.selectOption("low");
  // A software renderer can keep the page busy while the scene changes.
  await expect.poll(() => page.evaluate(() => {
    const saved = localStorage.getItem("dualscreen:graphics");
    return saved === null ? null : JSON.parse(saved).preset;
  }), { timeout: 20_000, message: "the selected Low preset is saved locally" }).toBe("low");
  await expect(preset).toHaveValue("low");
  await expect(dialog.getByText(/^Auto is using /)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close graphics settings" }).click();
  await expect(page.getByTestId("power-on")).toHaveCount(0);
  await expect(await revealSessionCode(page)).toHaveText("GRAPHICS");
  await expect(page.locator(".startup-scene.live")).toBeAttached();
});
