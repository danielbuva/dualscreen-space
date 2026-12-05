import { openConsoleMenu } from "./helpers";
import { expect, test, type Page } from "./test";
import { readFile } from "node:fs/promises";

async function start(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("dualscreen:v1")) return;
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 2, state: {
      profile: { nickname: "PrivateUser", message: "Private bio" }, hardware: { model: "lite", shell: "ice-blue", charm: "star", stylus: "silver" },
      view: "3d",
    } }));
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
  });
  await page.goto("/?s=CONFIGTEST");
}

async function panel(page: Page) {
  await openConsoleMenu(page);
  const accessories = page.getByRole("button", { name: "Accessories", exact: true });
  await accessories.click();
  await page.getByRole("button", { name: "Saved consoles", exact: true }).click();
  return page.getByRole("dialog", { name: "Saved consoles" });
}

test("saves separate consoles, renames, restores and round-trips a private appearance file", async ({ page }) => {
  test.setTimeout(100_000);
  await start(page);
  await openConsoleMenu(page);
  await expect(page.getByRole("group", { name: "Console model" }).getByRole("button")).toHaveText([
    "DualScreen", "DualScreen Lite", "DualScreen Camera", "DualScreen Camera XL",
  ]);
  let d = await panel(page);
  await d.getByRole("textbox", { name: "Configuration name" }).fill("Ice");
  await d.getByRole("button", { name: "Save current console" }).click();
  const selected = d.getByRole("combobox", { name: "Saved configuration" });
  await expect(selected).toHaveValue("Ice");
  await d.getByRole("button", { name: "Close", exact: true }).click();
  await openConsoleMenu(page);
  await page.getByTestId("console-model-dsixl").click();
  await openConsoleMenu(page);
  await page.getByTestId("console-shell-bronze").click();
  await page.getByRole("button", { name: "Accessories", exact: true }).click();
  await page.getByRole("button", { name: "Honey star" }).click();
  await page.getByRole("button", { name: "Lavender cat" }).click();
  await page.getByRole("button", { name: "Peach", exact: true }).click();
  await page.getByRole("combobox", { name: "Wrist strap" }).selectOption("pink");
  d = await panel(page);
  await d.getByRole("textbox", { name: "Configuration name" }).fill("Bronze");
  await d.getByRole("button", { name: "Save current console" }).click();
  await expect(selected).toHaveValue("Bronze");
  await d.getByRole("button", { name: "Rename", exact: true }).click();
  await d.getByRole("textbox", { name: "New name" }).fill("Weekend");
  await d.getByRole("button", { name: "Save name" }).click();
  await expect(selected).toHaveValue("Weekend");
  const downloaded = page.waitForEvent("download");
  await d.getByRole("button", { name: "Export JSON" }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("dualscreen-space-console-dsixl.json");
  const path = await download.path();
  const bytes = await readFile(path!);
  expect(JSON.parse(bytes.toString())).toEqual({ format: "dualscreen-console", version: 1, appearance: {
    model: "dsixl", shell: "bronze", charms: ["cat"], strap: "pink", stickers: ["peach"],
  } });
  await page.reload();
  d = await panel(page);
  await selected.selectOption("Ice");
  await d.getByRole("button", { name: "Load", exact: true }).click();
  await openConsoleMenu(page);
  await expect(page.getByTestId("console-model-lite")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("console-shell-ice-blue")).toHaveAttribute("aria-pressed", "true");
  const savedHardware = await page.evaluate(() => JSON.parse(localStorage.getItem("dualscreen:v1")!).state.hardware);
  expect(savedHardware).toMatchObject({ charms: ["star"], stylus: "silver", shellByModel: { dsixl: "bronze" } });
  await selected.selectOption("Weekend");
  await d.getByRole("button", { name: "Delete", exact: true }).click();
  await d.getByRole("button", { name: "Confirm delete", exact: true }).click();
  await expect(selected).toHaveValue("Ice");
  await d.locator('input[type="file"]').setInputFiles({ name: "console.json", mimeType: "application/json", buffer: bytes });
  await expect(selected).toHaveValue("DualScreen Camera XL · Bronze");
  await d.getByRole("button", { name: "Load", exact: true }).click();
  await openConsoleMenu(page);
  await expect(page.getByTestId("console-model-dsixl")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("console-shell-bronze")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Saved consoles" })).toBeFocused();
});

test("invalid import leaves the selected console and saved collection intact", async ({ page }) => {
  await start(page);
  const d = await panel(page);
  await d.getByRole("textbox", { name: "Configuration name" }).fill("Original");
  await d.getByRole("button", { name: "Save current console" }).click();
  await expect(d.getByRole("combobox", { name: "Saved configuration" })).toHaveValue("Original");
  await d.locator('input[type="file"]').setInputFiles({ name: "bad.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ format: "dualscreen-console", version: 1, appearance: {
      model: "dsixl", shell: "ice-blue", charms: [], stickers: [], strap: null,
    } })) });
  await expect(d.getByRole("alert")).toContainText("shell colour");
  await expect(d.locator("select option")).toHaveText(["Original"]);
  await openConsoleMenu(page);
  await expect(page.getByTestId("console-model-lite")).toHaveAttribute("aria-pressed", "true");
});
