import { devices, expect, test, type Locator, type Page } from "./test";
import { openConsoleMenu, useLowGraphics } from "./helpers";

const panels = [
  ["Graphics", "Graphics"],
  ["Games", "Your game cards"],
  ["Scrapbook", "Scrapbook"],
  ["Invite a friend", "Private room invitations"],
  ["Console setup", "Console setup"],
] as const;

async function backdropPoint(page: Page, panel: Locator) {
  const box = (await panel.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  const corners = [[3, 3], [width - 3, 3], [3, height - 3], [width - 3, height - 3]] as const;
  return corners.find(([x, y]) => x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height)!;
}

async function checkPanels(page: Page, baseURL: string, touch: boolean) {
  await useLowGraphics(page);
  await page.goto(new URL("/?s=BACKDROP", baseURL).href);
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
  for (const [trigger, name] of panels) {
    await openConsoleMenu(page);
    if (trigger === "Console setup") {
      await page.getByRole("button", { name: "Open lid", exact: true }).click();
      await page.waitForFunction(() => (window as any).__dualscreen.system.lidOpen);
      // The toolbar sits outside the menu, so opening the lid dismisses the menu.
      await openConsoleMenu(page);
      await page.getByTestId("power-on").click();
      await openConsoleMenu(page);
    }
    await page.getByRole("button", { name: trigger, exact: true }).click();
    const panel = page.getByRole("dialog", { name, exact: true });
    await expect(panel).toBeVisible();
    // Wait for the loaded shelf before taking the outside-tap coordinates.
    if (trigger === "Games") await expect(panel.getByTestId("games-import")).toBeVisible();
    const [x, y] = await backdropPoint(page, panel);
    if (touch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(panel).toBeHidden();
    const menu = page.getByTestId("side-menu-toggle");
    await expect(menu).toHaveAttribute("aria-expanded", ["Games", "Graphics", "Scrapbook"].includes(trigger) ? "false" : "true");
  }
}

test("clicking the backdrop dismisses page dialogs and Games", async ({ page, baseURL }) => {
  await checkPanels(page, baseURL!, false);
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Graphics", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Graphics", exact: true });
  const heading = (await panel.getByRole("heading").boundingBox())!;
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await page.mouse.down();
  await page.mouse.move(...await backdropPoint(page, panel), { steps: 5 });
  await page.mouse.up();
  await expect(panel).toBeVisible();
});

test("tapping outside dismisses page dialogs and Games on a phone viewport", async ({ browser, browserName, baseURL }) => {
  // The 3D startup scene alone may take up to 40 s on CI's software renderer, then every panel is
  // opened and dismissed in a fresh phone context: give the test room beyond the 45 s default.
  test.slow();
  const context = await browser.newContext(browserName === "webkit" ? devices["iPhone 15"] : devices["Pixel 7"]);
  try {
    await checkPanels(await context.newPage(), baseURL!, true);
  } finally {
    await context.close();
  }
});


test("clicking behind Game controls dismisses only the top dialog", async ({ page }) => {
  await page.goto("/?s=BACKDROP");
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Games", exact: true }).click();
  const games = page.getByRole("dialog", { name: "Your game cards" });
  await expect(games.getByTestId("games-import")).toBeVisible();
  await games.getByRole("button", { name: "Keybinds", exact: true }).click();
  const controls = page.getByRole("dialog", { name: "Keybinds", exact: true });
  await expect(controls).toBeVisible();
  await page.mouse.click(...await backdropPoint(page, controls));
  await expect(controls).toBeHidden();
  await expect(games).toBeVisible();
  await page.mouse.click(...await backdropPoint(page, games));
  await expect(games).toBeHidden();
});

test("a dialog still finishes closing when its exit animation is interrupted", async ({ page }) => {
  await page.goto("/?s=BACKDROP");
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Invite a friend", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Private room invitations", exact: true });
  await expect(panel).toBeVisible();
  const [x, y] = await backdropPoint(page, panel);
  await page.mouse.click(x, y);
  // Something else (a re-render, another fold, the browser) can cancel the exit mid-flight.
  await page.evaluate(() => {
    for (const animation of document.querySelector("dialog[data-state='closing']")?.getAnimations() ?? []) animation.cancel();
  });
  await expect(panel).toBeHidden();
  await expect(page.locator("dialog[data-state='closing']")).toHaveCount(0);
});
