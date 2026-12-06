import { expect, test, type Page } from "./test";
import { fileURLToPath } from "node:url";
import { closeConsoleMenu, openConsoleMenu, tap } from "./helpers";
import { advanceTestRom } from "../fixtures/advance";
import { syntheticNds } from "./fixtures";
import { advanceHomebrewGames } from "../../client/src/library/homebrew";

const ROM = fileURLToPath(new URL("../fixtures/roms/dist/dual-screen-input.nds", import.meta.url));

async function boot(page: Page) {
  await page.waitForFunction(() => Boolean((window as any).__dualscreen));
  await page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    if (system.power === "off") system.powerOn("menu");
    else system.launch("menu");
  });
  await expect(page.getByTestId("flat-bottom")).toBeVisible();
  await closeConsoleMenu(page);
  await page.waitForFunction(() => {
    const { system } = (window as any).__dualscreen;
    return system.activeAppId === "menu" && !system.transitioning;
  });
}

async function seed(page: Page, model: "lite" | "dsi") {
  await page.addInitScript((model) => {
    if (sessionStorage.getItem("shop-profile")) return;
    sessionStorage.setItem("shop-profile", "1");
    localStorage.setItem("dualscreen:v1", JSON.stringify({
      state: {
        profile: { nickname: "Tester", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true },
        hardware: { model }, view: "flat",
      },
      version: 4,
    }));
  }, model);
  await page.goto("/?s=SHOPTEST");
  await boot(page);
}

const selection = (page: Page) => page.evaluate(() => (window as any).__dualscreen.app?.menuSelection?.());
function press(page: Page, button: string) {
  return page.evaluate((button) => {
    const { system } = (window as any).__dualscreen;
    system.button(button, true);
    system.button(button, false);
  }, button);
}

async function controls(page: Page) {
  const shop = page.locator(".shop-controls");
  await shop.getByText("Shop controls", { exact: true }).click();
  return shop;
}

test("Shop validates a catalog file, then adds an own file to the Lite shelf", async ({ page }) => {
  await page.addInitScript(() => {
    // Record the official destination without opening an external tab in CI.
    window.open = (url) => {
      if (url) document.documentElement.dataset.shopSource = String(url);
      return null;
    };
  });
  await seed(page, "lite");
  await tap(page, 182, 178);
  const shop = await controls(page);
  await shop.getByRole("button", { name: "Wordle", exact: true }).click();
  await expect(shop).toContainText("Rocket Robz");
  await shop.getByRole("button", { name: "Get (free)" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-shop-source", "https://github.com/Epicpkmn11/WordleDS/releases/tag/v3.2.3");

  let picking = page.waitForEvent("filechooser");
  await shop.getByRole("button", { name: "Choose .nds file" }).click();
  await (await picking).setFiles({
    name: "wrong-release.nds", mimeType: "application/octet-stream", buffer: syntheticNds("OTHER"),
  });
  await expect(shop.getByRole("status")).toContainText("file size differs");
  await shop.getByRole("button", { name: "Back", exact: true }).click();
  await shop.getByRole("button", { name: "Your file" }).click();
  await shop.getByRole("button", { name: "Add your own file" }).click();
  picking = page.waitForEvent("filechooser");
  await shop.getByRole("button", { name: "Choose game file" }).click();
  await (await picking).setFiles(ROM);
  await expect(shop.getByRole("status")).toContainText("Added to your game card shelf");
  await shop.getByRole("button", { name: "Menu", exact: true }).click();

  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await expect(page.getByTestId("games-card")).toContainText("PCTDUALSCRN");
});

test("Healz downloads from the developer and offers manual import if the file fails verification", async ({ page }) => {
  const healz = advanceHomebrewGames.find((game) => game.id === "healz")!;
  let downloadRequests = 0;
  await page.route(healz.direct!.url, async (route) => {
    downloadRequests++;
    await route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      contentType: "application/octet-stream",
      body: Buffer.from(advanceTestRom()),
    });
  });
  await page.addInitScript(() => {
    window.open = (url) => {
      if (url) document.documentElement.dataset.shopSource = String(url);
      return null;
    };
  });
  await seed(page, "lite");
  await tap(page, 182, 178);
  const shop = await controls(page);
  await shop.getByRole("button", { name: "Advance", exact: true }).click();
  await expect(shop.getByRole("group", { name: "Titles" }).getByRole("button"))
    .toHaveText(["Healz", "Hyperspace Roll", "Nonogram Advance", "MORDOBOY"]);
  await shop.getByRole("button", { name: "More titles" }).click();
  await expect(shop.getByRole("group", { name: "Titles" }).getByRole("button"))
    .toHaveText(["notenogram", "Noonlight Paradox"]);
  await shop.getByRole("button", { name: "Previous titles" }).click();
  await shop.getByRole("button", { name: "Healz", exact: true }).click();
  await expect(shop).toContainText("GalacticInsight (jaswged)");
  await expect(shop).toContainText("Apache-2.0");
  await expect(shop.getByRole("status")).toContainText("Downloads from the developer’s GitHub repository");
  expect(downloadRequests).toBe(0);
  await shop.getByRole("button", { name: "Get (free)" }).click();
  await expect(shop.getByRole("status")).toContainText("file size differs");
  expect(downloadRequests).toBe(1);
  await expect(page.locator("html")).not.toHaveAttribute("data-shop-source", /.+/);
  await shop.getByRole("button", { name: "Official page" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-shop-source", healz.url);
  const picking = page.waitForEvent("filechooser");
  await shop.getByRole("button", { name: "Choose .gba file" }).click();
  await (await picking).setFiles({
    name: "advance-fixture.gba", mimeType: "application/octet-stream", buffer: Buffer.from(advanceTestRom()),
  });
  await expect(shop.getByRole("status")).toContainText("Added to your game card shelf");
  expect(await page.evaluate(() => (window as any).__dualscreen.library.getState().cartridges)).toEqual([
    expect.objectContaining({ label: "Healz", kind: "gba", platform: "gba" }),
  ]);
});

test("a Camera menu title survives reload and launches without a card", async ({ page }) => {
  await seed(page, "dsi");
  await expect.poll(() => selection(page)).toBe("picturechat");
  await press(page, "RIGHT");
  await press(page, "RIGHT");
  await expect.poll(() => selection(page)).toBe("shop");
  await press(page, "A");
  const shop = await controls(page);
  await shop.getByRole("button", { name: "Advance", exact: true }).click();
  await shop.getByRole("button", { name: "Healz", exact: true }).click();
  await expect(shop.getByRole("status")).toContainText("Advance cartridges need a DualScreen or DualScreen Lite.");
  await expect(shop.getByRole("button", { name: "Official page" })).toBeVisible();
  await expect(shop.getByRole("button", { name: "Get (free)" })).toHaveCount(0);
  await shop.getByRole("button", { name: "Back", exact: true }).click();
  await shop.getByRole("button", { name: "Your file" }).click();
  await shop.getByRole("button", { name: "Add your own file" }).click();
  let picking = page.waitForEvent("filechooser");
  await shop.getByRole("button", { name: "Choose game file" }).click();
  await (await picking).setFiles({
    name: "advance.gba", mimeType: "application/octet-stream", buffer: Buffer.from(advanceTestRom()),
  });
  await expect(shop.getByRole("status")).toHaveText("Advance cartridges need a DualScreen or DualScreen Lite.");
  expect(await page.evaluate(() => (window as any).__dualscreen.library.getState().downloadedTitles)).toEqual([]);

  picking = page.waitForEvent("filechooser");
  await shop.getByRole("button", { name: "Choose game file" }).click();
  await (await picking).setFiles(ROM);
  await expect(shop.getByRole("status")).toHaveText("Installed on the console menu.");

  await page.reload();
  await boot(page);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.library.getState().downloadedTitles.length)).toBe(1);
  // Picture chat, settings, Shop and Flipbook come before installed titles.
  for (let step = 0; step < 4; step++) await press(page, "RIGHT");
  await expect.poll(() => selection(page)).toMatch(/^downloaded:/);
  await press(page, "A");
  await expect.poll(() => page.evaluate(() => {
    const { system, app } = (window as any).__dualscreen;
    return { app: system.activeAppId, slot: system.cartridge, phase: app?.state?.phase, label: app?.state?.card?.label };
  }), { timeout: 20_000 }).toEqual({ app: "game", slot: null, phase: "running", label: "PCTDUALSCRN" });
});
