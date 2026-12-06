import { expect, test, type Page } from "./test";
import { closeConsoleMenu, tap } from "./helpers";

// The shipped app has no community provider yet: it opens on its "not here
// yet" post and must not contact any community service. Community screens
// are covered by tests/unit/apps/flipbook.test.ts with an in-memory provider.
function watchRequests(page: Page) {
  const external: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && !["127.0.0.1", "localhost"].includes(url.hostname)) external.push(url.href);
  });
  return external;
}

async function boot(page: Page, model: "lite" | "dsi") {
  await page.addInitScript((model) => {
    if (sessionStorage.getItem("flipbook-profile")) return;
    sessionStorage.setItem("flipbook-profile", "1");
    localStorage.setItem("dualscreen:v1", JSON.stringify({
      state: {
        profile: { nickname: "Tester", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true },
        hardware: { model }, view: "flat",
      },
      version: 4,
    }));
  }, model);
  await page.goto("/?s=FLIPBOOK");
  await page.waitForFunction(() => Boolean((window as any).__dualscreen));
  await page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    if (system.power === "off") system.powerOn("menu");
    else system.launch("menu");
  });
  await expect(page.getByTestId("flat-bottom")).toBeVisible();
  await closeConsoleMenu(page);
  await settled(page, "menu");
}

function settled(page: Page, id: string) {
  return page.waitForFunction((id) => {
    const { system } = (window as any).__dualscreen;
    return system.activeAppId === id && !system.transitioning;
  }, id);
}

function press(page: Page, button: string) {
  return page.evaluate((button) => {
    const { system } = (window as any).__dualscreen;
    system.button(button, true);
    system.button(button, false);
  }, button);
}

async function controls(page: Page) {
  const panel = page.locator(".flipbook-controls");
  await expect(panel).toBeVisible();
  if (!(await panel.evaluate((node) => (node as HTMLDetailsElement).open))) {
    await panel.getByText("Flipbook controls", { exact: true }).click();
  }
  return panel;
}

async function studioReply(page: Page, method: "GET" | "POST") {
  const response = await page.waitForResponse((reply) => new URL(reply.url()).pathname === "/api/studio-interest" && reply.request().method() === method);
  expect(response.status()).toBe(200);
  return response.json() as Promise<{ count: number; interested: boolean }>;
}

const button = (panel: ReturnType<Page["locator"]>, name: string | RegExp) =>
  panel.getByRole("button", { name, exact: typeof name === "string" });

test("Flipbook opens on its coming-soon post, links out and counts Studio interest", async ({ page }) => {
  await page.addInitScript(() => {
    window.open = (url) => {
      if (url) document.documentElement.dataset.flipbookOpened = String(url);
      return null;
    };
  });
  const external = watchRequests(page);
  await boot(page, "lite");
  await tap(page, 73, 178);
  await settled(page, "flipbook");
  let panel = await controls(page);
  await expect(panel.getByRole("heading")).toHaveText("Flipbook");
  await expect(panel.getByRole("status")).toHaveText(/^Coming soon: watching community flipbooks from RexiMemo\./);
  await expect(panel.getByRole("button")).toHaveText(["Studio: would you make flipbooks?", "Watch now on RexiMemo", "Back"]);

  await button(panel, "Watch now on RexiMemo").click();
  await expect(page.locator("html")).toHaveAttribute("data-flipbook-opened", "https://reximemo.net/");

  await button(panel, "Studio: would you make flipbooks?").click();
  const status = panel.getByRole("status");
  await expect(status).toHaveText(/^\d+ (person wants|people want) to make Flipbooks\.$/);
  expect(await page.evaluate(() => localStorage.getItem("dualscreen:studio-interest"))).toBeNull();
  // The count is shared with tests running in parallel, so the screen is checked
  // against the Worker's own reply rather than a number read earlier.
  const vote = studioReply(page, "POST");
  await button(panel, "I'd like to make Flipbooks!").click();
  const voted = await vote;
  expect(voted.interested).toBe(true);
  await expect(status).toHaveText(new RegExp(`^${voted.count} (person wants|people want) to make Flipbooks\\. You're one of them\\.$`));
  await button(panel, "Back").click();
  await expect(panel.getByRole("status")).toHaveText(/^Coming soon/);

  // Back leaves for the menu and takes the controls with it; reopening starts fresh.
  await button(panel, "Back").click();
  await settled(page, "menu");
  await expect(page.locator(".flipbook-controls")).toHaveCount(0);
  await tap(page, 73, 178);
  await settled(page, "flipbook");
  panel = await controls(page);
  await button(panel, "Studio: would you make flipbooks?").click();
  await expect(panel.getByRole("status")).toContainText("You're one of them.");
  const withdrawal = studioReply(page, "POST");
  await button(panel, "Take back my interest").click();
  const withdrawn = await withdrawal;
  expect(withdrawn.interested).toBe(false);
  await expect(panel.getByRole("status")).toHaveText(new RegExp(`^${withdrawn.count} (person wants|people want) to make Flipbooks\\.$`));

  // Nothing but the app's own origin was contacted, and the decoder never loaded.
  expect(external).toEqual([]);
  expect(await page.evaluate(() => performance.getEntriesByType("resource").some((entry) => /PpmParser/.test(entry.name)))).toBe(false);
});

test("Flipbook opens from the Camera carousel and keeps a Studio vote across reloads", async ({ page }) => {
  const external = watchRequests(page);
  await boot(page, "dsi");
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.menuSelection?.())).toBe("picturechat");
  for (let step = 0; step < 3; step++) await press(page, "RIGHT");
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.menuSelection?.())).toBe("flipbook");
  await press(page, "A");
  await settled(page, "flipbook");
  const panel = await controls(page);
  await expect(panel.getByRole("status")).toHaveText(/^Coming soon/);
  await button(panel, "Studio: would you make flipbooks?").click();
  await expect(panel.getByRole("status")).toHaveText(/people? want/);
  await button(panel, "I'd like to make Flipbooks!").click();
  await expect(panel.getByRole("status")).toContainText("You're one of them.");

  await page.reload();
  await page.waitForFunction(() => Boolean((window as any).__dualscreen));
  await page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    if (system.power === "off") system.powerOn("menu");
    else system.launch("menu");
  });
  await settled(page, "menu");
  await page.evaluate(() => (window as any).__dualscreen.system.launch("flipbook"));
  await settled(page, "flipbook");
  const again = await controls(page);
  await button(again, "Studio: would you make flipbooks?").click();
  await expect(again.getByRole("status")).toContainText("You're one of them.");
  await button(again, "Take back my interest").click();
  await expect(again.getByRole("status")).not.toContainText("You're one of them.");
  // B steps back to the post, then to the menu.
  await press(page, "B");
  await expect(again.getByRole("status")).toHaveText(/^Coming soon/);
  await press(page, "B");
  await settled(page, "menu");
  expect(external).toEqual([]);
});
