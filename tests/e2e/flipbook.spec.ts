import { expect, test, type Page } from "./test";
import { closeConsoleMenu, tap } from "./helpers";
import { createReximemoFixture, FIXTURE_CORS, FIXTURE_LOGIN_CODE, type FixtureOptions } from "../fixtures/flipbook/reximemo";

// RexiMemo is never contacted: every request to its origin is answered by the
// local fixture, which follows the documented v1 API. The shipped app and its
// adapter are the production build, unchanged.
async function serveFixture(page: Page, options: FixtureOptions = {}) {
  const fixture = createReximemoFixture(options);
  const requests: string[] = [];
  await page.route("https://reximemo.net/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: FIXTURE_CORS });
    requests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    const response = await fixture.handle({
      method: request.method(), url: request.url(), headers: request.headers(), body: request.postData(),
    });
    await route.fulfill({ status: response.status, headers: { ...response.headers, ...FIXTURE_CORS }, body: Buffer.from(response.body) });
  });
  return { fixture, requests };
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

const button = (panel: ReturnType<Page["locator"]>, name: string | RegExp) =>
  panel.getByRole("button", { name, exact: typeof name === "string" });

test("Flipbook browses, plays, signs in and joins in through the RexiMemo API", async ({ page }) => {
  await page.addInitScript(() => {
    window.open = (url) => {
      if (url) document.documentElement.dataset.flipbookOpened = String(url);
      return null;
    };
  });
  const { fixture, requests } = await serveFixture(page);
  await boot(page, "lite");
  // Nothing is fetched from the community service until the app opens.
  expect(requests).toEqual([]);

  await tap(page, 73, 178);
  await settled(page, "flipbook");
  let panel = await controls(page);
  await expect(panel.getByRole("heading")).toHaveText("Flipbook");
  await expect(button(panel, "Run by Fig & Ink")).toBeVisible();
  await expect(button(panel, "New")).toHaveAttribute("aria-pressed", "true");
  await button(panel, "Popular").click();
  await expect(button(panel, "Popular")).toHaveAttribute("aria-pressed", "true");
  await button(panel, "Channels").click();
  await expect(button(panel, "Bounce Club")).toBeVisible();
  await button(panel, "New").click();

  // Playback: the real file plays at its own speed and loops.
  await button(panel, "Run by Fig & Ink").click();
  await expect(panel.getByRole("heading")).toHaveText("Run by Fig & Ink");
  const scrub = panel.getByRole("button", { name: /^Frame \d+ of 24$/ });
  await expect(scrub).toBeVisible();
  await expect(button(panel, "Pause")).toBeVisible();
  const frameAt = async () => Number((await scrub.textContent())!.match(/Frame (\d+)/)![1]);
  const first = await frameAt();
  await expect.poll(frameAt).not.toBe(first);
  await button(panel, "Pause").click();
  await expect(button(panel, "Play")).toBeVisible();
  const paused = await frameAt();
  await page.waitForTimeout(400);
  expect(await frameAt()).toBe(paused);
  await button(panel, "Back to the first frame").click();
  await expect(scrub).toHaveText("Frame 1 of 24");
  expect(requests.some((line) => line.endsWith("/file.ppm"))).toBe(true);

  // Community actions ask for sign-in first, then go through with a login code.
  await button(panel, /^Give a star/).click();
  await expect(panel.getByRole("heading")).toHaveText("Sign in");
  await button(panel, "Enter login code").click();
  await panel.getByRole("textbox", { name: "One-time login code" }).fill(FIXTURE_LOGIN_CODE.toLowerCase());
  await panel.getByRole("button", { name: "OK", exact: true }).click();
  await expect(panel.getByRole("heading")).toHaveText("Run by Fig & Ink");
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).key, "dualscreen:flipbook-session")).toMatch(/^rxm_/);

  await button(panel, /^Give a star/).click();
  await expect(panel.getByRole("status")).toContainText(/star/i);
  await expect.poll(() => fixture.state.stars.get("f_fixture029")).toBe(1);
  await button(panel, "Add to favourites").click();
  await expect(button(panel, "Remove from favourites")).toBeVisible();
  await expect.poll(() => fixture.state.favorites.has("f_fixture029")).toBe(true);

  await button(panel, /^Comments/).click();
  await button(panel, "Write a comment").click();
  await panel.getByRole("textbox").fill("Lovely walk cycle");
  await panel.getByRole("button", { name: "OK", exact: true }).click();
  await expect(button(panel, "Pencil Pip: Lovely walk cycle")).toBeVisible();
  await button(panel, "Back").click();

  await button(panel, "Creator: Fig & Ink").click();
  await button(panel, "Follow Fig & Ink").click();
  await expect(button(panel, "Unfollow Fig & Ink")).toBeVisible();
  await expect.poll(() => fixture.state.following.has("u_fig")).toBe(true);
  await button(panel, "Open profile on RexiMemo").click();
  await expect(page.locator("html")).toHaveAttribute("data-flipbook-opened", "https://reximemo.net/user/@FigAndInk");
  await press(page, "B");
  await press(page, "B");

  // Search shares one request across its tabs.
  await button(panel, "Search").click();
  await panel.getByRole("textbox").fill("bounce");
  await panel.getByRole("button", { name: "OK", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("results");
  await button(panel, /^Channels/).click();
  await expect(button(panel, "Bounce Club")).toBeVisible();
  expect(requests.filter((line) => line.startsWith("GET /api/v1/search")).length).toBe(1);

  // Leaving cancels work and returns to the menu; opening again starts fresh.
  await press(page, "B");
  await press(page, "B");
  await settled(page, "menu");
  await expect(page.locator(".flipbook-controls")).toHaveCount(0);
  await tap(page, 73, 178);
  await settled(page, "flipbook");
  panel = await controls(page);
  await expect(button(panel, "Me")).toBeVisible();
});

test("Flipbook opens from the Camera carousel and counts Studio interest once per browser", async ({ page }) => {
  await serveFixture(page);
  await boot(page, "dsi");
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.menuSelection?.())).toBe("picturechat");
  for (let step = 0; step < 3; step++) await press(page, "RIGHT");
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.menuSelection?.())).toBe("flipbook");
  await press(page, "A");
  await settled(page, "flipbook");
  const panel = await controls(page);
  await button(panel, "Studio").click();
  const status = panel.getByRole("status");
  await expect(status).toHaveText(/^\d+ (person wants|people want) to make Flipbooks\.$/);
  const before = Number((await status.textContent())!.match(/^\d+/)![0]);
  expect(await page.evaluate(() => localStorage.getItem("dualscreen:studio-interest"))).toBeNull();

  await button(panel, "I'd like to make Flipbooks!").click();
  await expect(status).toContainText("You're one of them.");
  expect(Number((await status.textContent())!.match(/^\d+/)![0])).toBe(before + 1);

  // The count is shared and persistent: it survives a reload and is still this browser's vote.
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
  await button(again, "Studio").click();
  await expect(again.getByRole("status")).toContainText("You're one of them.");
  await button(again, "Take back my interest").click();
  await expect(again.getByRole("status")).toHaveText(new RegExp(`^${before} (person wants|people want) to make Flipbooks\\.$`));
});

test("Flipbook explains an unreachable service, sign-in walls and rate limits", async ({ page }) => {
  await page.route("https://reximemo.net/**", (route) => route.abort("failed"));
  await boot(page, "lite");
  await tap(page, 73, 178);
  await settled(page, "flipbook");
  let panel = await controls(page);
  await expect(panel.getByRole("status")).toHaveText(/^Can.t reach RexiMemo\. /);
  await expect(button(panel, "Try again")).toBeVisible();

  await page.unroute("https://reximemo.net/**");
  const { requests } = await serveFixture(page, { requireAuth: true, failures: [{ path: /^\/flipnotes$/, status: 429, retryAfter: 2, times: 1 }] });
  await button(panel, "Try again").click();
  await expect(panel.getByRole("status")).toHaveText("Taking a short break. RexiMemo asked Flipbook to slow down. Try again in 2 s.");
  // While RexiMemo asks for a pause, Flipbook doesn't send anything.
  const sent = requests.length;
  await button(panel, "Popular").click();
  await expect(panel.getByRole("status")).toContainText("Taking a short break.");
  expect(requests.length).toBe(sent);
  await page.waitForTimeout(2_100);
  await button(panel, "Try again").click();
  await expect(panel.getByRole("status")).toHaveText(/^Sign in to continue\. /);
  await expect(panel.locator("[data-action=recover-signin]")).toHaveText("Sign in");
});
