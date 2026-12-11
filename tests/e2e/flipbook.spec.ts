import { expect, test, type Page } from "./test";
import { closeConsoleMenu, tap } from "./helpers";
import { COMMUNITY_API_PATH } from "../../shared/src/community";
import { createReximemoFixture, FIXTURE_KEY, FIXTURE_LOGIN_CODE } from "../fixtures/flipbook/reximemo";

// Flipbook reaches RexiMemo only through the site's own relay. Here the relay's
// path is answered in the browser by the local RexiMemo fixture (original
// generated animations, made-up creators), so no request leaves this machine.
// The relay itself is covered by tests/worker/community.test.ts.
async function fakeRelay(page: Page) {
  const fixture = createReximemoFixture();
  const seen: { path: string; method: string; authorization?: string }[] = [];
  await page.route(`**${COMMUNITY_API_PATH}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    seen.push({ path: url.pathname.slice(COMMUNITY_API_PATH.length) + url.search, method: request.method(), authorization: request.headers().authorization });
    const answer = await fixture.handle({ method: request.method(), url: url.href, headers: request.headers(), body: request.postData() });
    await route.fulfill({ status: answer.status, headers: answer.headers, body: Buffer.from(answer.body) });
  });
  return { fixture, seen };
}

function captureLinks(page: Page) {
  return page.addInitScript(() => {
    window.open = (url) => {
      if (url) document.documentElement.dataset.flipbookOpened = String(url);
      return null;
    };
  });
}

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

test("Flipbook browses RexiMemo through the relay, plays, links to the original and joins in after sign-in", async ({ page }) => {
  await captureLinks(page);
  const relay = await fakeRelay(page);
  const external = watchRequests(page);
  await boot(page, "lite");
  await tap(page, 73, 178);
  await settled(page, "flipbook");
  const panel = await controls(page);
  // The title page first: it asks the relay for nothing.
  await expect(panel.getByRole("heading")).toHaveText("Flipbook");
  await expect(panel.getByRole("status")).toHaveText(/^Flipbook\. Watch flipbooks, or open Studio\./);
  expect(relay.seen).toEqual([]);
  await button(panel, "Watch flipbooks").click();
  await expect(button(panel, "Run by Fig & Ink")).toBeVisible();
  expect(relay.seen[0]).toEqual({ path: "/flipnotes?page=1&per_page=24&sort=new", method: "GET", authorization: undefined });
  await expect(panel.getByRole("status")).toHaveText(/^Page 1/);

  // Play: the decoder loads only now, and the original page is one tap away.
  await button(panel, "Run by Fig & Ink").click();
  await expect(panel.getByRole("heading")).toHaveText("Run by Fig & Ink");
  await expect(button(panel, "Pause")).toBeVisible();
  expect(await page.evaluate(() => performance.getEntriesByType("resource").some((entry) => /PpmParser/.test(entry.name)))).toBe(true);
  expect(relay.seen.map(({ path }) => path)).toEqual(expect.arrayContaining(["/flipnotes/f_fixture029", "/flipnotes/f_fixture029/file.ppm"]));
  await expect(button(panel, "Creator: Fig & Ink")).toBeVisible();
  await button(panel, "Open on RexiMemo").click();
  await expect(page.locator("html")).toHaveAttribute("data-flipbook-opened", "https://reximemo.net/watch/f_fixture029");

  // A star needs the person's own sign-in, from a one-time login code.
  await button(panel, /^Give a star/).click();
  await expect(panel.getByRole("heading")).toHaveText("Sign in");
  await button(panel, "Enter login code").click();
  await panel.getByRole("textbox").fill(FIXTURE_LOGIN_CODE.toLowerCase());
  await button(panel, "OK").click();
  await expect(panel.getByRole("heading")).toHaveText("Run by Fig & Ink");
  await button(panel, /^Give a star/).click();
  await expect.poll(() => relay.fixture.state.stars.get("f_fixture029")).toBe(1);
  const star = relay.seen.find(({ path, method }) => method === "POST" && path === "/flipnotes/f_fixture029/stars")!;
  expect(star.authorization).toBe(`Bearer ${FIXTURE_KEY}`);
  // The login-code exchange and public lists carry no credential; the person's never appears in a URL.
  expect(relay.seen.find(({ path }) => path === "/auth/login-code")!.authorization).toBeUndefined();
  expect(relay.seen.filter(({ path }) => /thumbnail\.png$/.test(path)).every(({ authorization }) => !authorization)).toBe(true);
  expect(relay.seen.every(({ path }) => !path.includes(FIXTURE_KEY))).toBe(true);
  await button(panel, "Add to favourites").click();
  await expect.poll(() => relay.fixture.state.favorites.has("f_fixture029")).toBe(true);

  // B steps back to browsing, then the title page, then the menu, and the controls go with the app.
  await press(page, "B");
  await expect(button(panel, "Run by Fig & Ink")).toBeVisible();
  await press(page, "B");
  await expect(panel.getByRole("status")).toHaveText(/^Flipbook\./);
  await press(page, "B");
  await settled(page, "menu");
  await expect(page.locator(".flipbook-controls")).toHaveCount(0);
  expect(external).toEqual([]);
});

test("Flipbook opens from the Camera carousel and keeps a sign-in and a Studio vote across reloads", async ({ page }) => {
  const relay = await fakeRelay(page);
  const external = watchRequests(page);
  await boot(page, "dsi");
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.menuSelection?.())).toBe("picturechat");
  for (let step = 0; step < 3; step++) await press(page, "RIGHT");
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.menuSelection?.())).toBe("flipbook");
  await press(page, "A");
  await settled(page, "flipbook");
  const panel = await controls(page);
  await expect(panel.getByRole("status")).toHaveText(/^Flipbook\./);

  // Sign in from the title page's account badge.
  await button(panel, "Sign in").click();
  await button(panel, "Enter login code").click();
  await panel.getByRole("textbox").fill(FIXTURE_LOGIN_CODE);
  await button(panel, "OK").click();
  // Signing in returns to the title page, now signed in.
  await expect(button(panel, "Your account")).toBeVisible();
  await button(panel, "Studio: make flipbooks").click();
  await expect(panel.getByRole("status")).toHaveText(/(person wants|people want)/);
  // The count is shared with tests running in parallel, so the screen is checked
  // against the Worker's own reply rather than a number read earlier.
  const vote = studioReply(page, "POST");
  await button(panel, "I'd like to make Flipbooks!").click();
  const voted = await vote;
  expect(voted.interested).toBe(true);
  await expect(panel.getByRole("status")).toHaveText(new RegExp(`^${voted.count} (person wants|people want) to make Flipbooks\\. You're one of them\\.$`));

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
  await expect(button(again, "Your account")).toBeVisible();
  await button(again, "Studio: make flipbooks").click();
  await expect(again.getByRole("status")).toContainText("You're one of them.");
  const withdrawal = studioReply(page, "POST");
  await button(again, "Take back my interest").click();
  const withdrawn = await withdrawal;
  expect(withdrawn.interested).toBe(false);
  await expect(again.getByRole("status")).toHaveText(new RegExp(`^${withdrawn.count} (person wants|people want) to make Flipbooks\\.$`));
  await press(page, "B");
  await press(page, "B");
  await settled(page, "menu");
  expect(relay.seen.filter(({ path }) => path === "/me").every(({ authorization }) => authorization === `Bearer ${FIXTURE_KEY}`)).toBe(true);
  expect(external).toEqual([]);
});
