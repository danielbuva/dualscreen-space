import { openConsoleMenu } from "./helpers";
import { expect, test, type Page } from "./test";
import { readFile } from "node:fs/promises";

async function panel(page: Page, name: string) {
  await openConsoleMenu(page);
  const picker = page.getByRole("button", { name: "Accessories", exact: true });
  if (await picker.getAttribute("aria-expanded") !== "true") await picker.click();
  await page.getByRole("button", { name, exact: true }).click();
  return page.getByRole("dialog", { name });
}
const hardware = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("dualscreen:v1")!).state.hardware);

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
test("design a lid with touch, pointer and keyboard, then restore its portable configuration", async ({ page }) => {
  test.setTimeout(100_000);
  const accessoryRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/(AccessoryPanel|ShellEditor)-[^/]+\.js$/.test(path)) accessoryRequests.push(path);
  });
  await page.addInitScript(() => {
    if (localStorage.getItem("dualscreen:v1")) return;
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { hardware: {
      model: "lite", shell: "ice-blue", stickers: ["peach", "cloud"], charms: ["star"], strap: "blue",
    } } }));
  });
  await page.goto("/?s=SHELLTEST");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 45_000 });
  expect(accessoryRequests).toEqual([]);
  let editor = await panel(page, "Design shell");
  await expect(editor).toBeVisible();
  expect(accessoryRequests.map((path) => path.split("/").at(-1)?.split("-")[0])).toEqual(["AccessoryPanel", "ShellEditor"]);
  const canvas = editor.locator("canvas");
  await expect(editor.getByLabel("Selected sticker")).toHaveValue("cloud");
  const box = (await canvas.boundingBox())!;
  const modal = (await editor.boundingBox())!;
  expect(modal.width).toBeLessThanOrEqual(390);
  await page.touchscreen.tap(box.x + box.width * 0.50, box.y + box.height * 0.54);
  await expect(editor.getByRole("slider", { name: "Horizontal position" })).toHaveValue("50");
  await page.mouse.move(box.x + box.width * .50, box.y + box.height * .54);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .60, box.y + box.height * .44, { steps: 4 });
  await page.mouse.up();
  await canvas.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(editor.getByRole("slider", { name: "Horizontal position" })).toHaveValue("65");
  await editor.getByRole("slider", { name: "Rotation" }).fill("45");
  await editor.getByRole("slider", { name: "Scale" }).fill("150");
  const horizontal = editor.getByRole("slider", { name: "Horizontal position" });
  const vertical = editor.getByRole("slider", { name: "Vertical position" });
  await horizontal.fill("80"); await vertical.fill("64"); // Overlap the peach.
  const artwork = () => canvas.evaluate((node) => node.toDataURL());
  const cloudOnTop = await artwork();
  await editor.getByRole("button", { name: "Send backward" }).click();
  await expect.poll(artwork).not.toBe(cloudOnTop);
  await horizontal.fill("65"); await vertical.fill("44");
  await expect(editor.getByText("Layer 1 of 2")).toBeVisible();
  await editor.getByLabel("Shell colour", { exact: true }).fill("#946ac4");
  await editor.screenshot({ path: test.info().outputPath("lid-editor.png") });
  await test.info().attach("lid-editor", { path: test.info().outputPath("lid-editor.png"), contentType: "image/png" });
  await editor.getByRole("button", { name: "Apply design" }).click();
  await expect(page.getByRole("button", { name: "Design shell" })).toBeFocused();
  const design = await hardware(page);
  expect(design).toMatchObject({ shell: "#946ac4", stickers: ["cloud", "peach"], charms: ["star"], strap: "blue",
    stickerPlacement: { cloud: { rotation: 45, scale: 1.5 } } });
  expect(design.stickerPlacement.cloud.x).toBeCloseTo(0.65, 2);
  await openConsoleMenu(page);
  await expect(page.getByTestId("console-shell-#946ac4")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Accessories", exact: true }).click();
  await page.getByRole("button", { name: "Close lid" }).click();
  await expect(page.getByRole("button", { name: "Open lid" })).toBeVisible();
  await page.waitForFunction(() => (window as any).__dualscreen.system.lidOpen === false);
  await page.screenshot({ path: test.info().outputPath("custom-console.png") });
  await test.info().attach("custom-console", { path: test.info().outputPath("custom-console.png"), contentType: "image/png" });
  await page.reload();
  const persisted = await hardware(page);
  expect(persisted.stickerPlacement).toEqual(design.stickerPlacement);
  let saved = await panel(page, "Saved consoles");
  await saved.getByRole("textbox", { name: "Configuration name" }).fill("Purple");
  await saved.getByRole("button", { name: "Save current console" }).click();
  const downloading = page.waitForEvent("download");
  await saved.getByRole("button", { name: "Export JSON" }).click();
  const bytes = await readFile((await (await downloading).path())!);
  const config = JSON.parse(bytes.toString());
  expect(config.version).toBe(2);
  expect(config.appearance.stickerPlacement).toEqual(design.stickerPlacement);
  await saved.getByRole("button", { name: "Close", exact: true }).click();
  editor = await panel(page, "Design shell");
  await editor.getByTestId("console-shell-jet-black").click();
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await hardware(page)).shell).toBe("#946ac4");
  saved = await panel(page, "Saved consoles");
  const file = saved.locator('input[type="file"]');
  const legacy = { format: "dualscreen-console", version: 1, appearance: {
    model: "lite", shell: "polar-white", stickers: ["cloud"], charms: [], strap: null,
  } };
  await file.setInputFiles({ name: "legacy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(legacy)) });
  await expect(saved.getByRole("combobox", { name: "Saved configuration", exact: true })).toHaveValue("DualScreen Lite · Polar White");
  await saved.getByRole("button", { name: "Load", exact: true }).click();
  expect((await hardware(page)).stickerPlacement).toEqual({});
  await file.setInputFiles({ name: "design.json", mimeType: "application/json", buffer: bytes });
  await expect(saved.getByRole("combobox", { name: "Saved configuration", exact: true })).toHaveValue("DualScreen Lite · Custom #946ac4");
  await saved.getByRole("button", { name: "Load", exact: true }).click();
  expect((await hardware(page)).stickerPlacement).toEqual(design.stickerPlacement);
});
