import { devices, expect, test } from "./test";
import { openConsoleMenu, settleConsoleMenu, useLowGraphics } from "./helpers";

test("phone view keeps the camera and lid controls outside the console deck", async ({ browser, browserName, baseURL }) => {
  const context = await browser.newContext({
    ...(browserName === "webkit" ? devices["iPhone 15"] : devices["Pixel 7"]),
    baseURL,
  });
  try {
    const page = await context.newPage();
    await useLowGraphics(page);
    await page.goto("/?s=MENUTEST");
    const toggle = page.getByRole("button", { name: "Menu", exact: true });
    const drawer = page.locator("#side-menu");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(drawer).toBeHidden();
    await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
    for (const name of ["Focus", "Lock camera", "Open lid"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("radiogroup", { name: "Console orientation" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Console model" }).locator('button[aria-pressed="true"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Invite a friend" })).toHaveCount(0);
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(drawer.getByRole("group", { name: "Console model" })).toBeVisible();
    const models = drawer.getByRole("group", { name: "Console model" }).getByRole("button");
    await expect(models).toHaveCount(4);
    await expect(models.locator("*")).toHaveCount(0);
    await settleConsoleMenu(page);
    const boxes = await models.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
    expect(boxes.every((box, index) => box.top === boxes[0].top && (index === 0 || box.left > boxes[index - 1].left))).toBe(true);
    await expect(models.last()).toBeInViewport();
    await drawer.getByRole("button", { name: "Scrapbook", exact: true }).tap();
    const scrapbook = page.getByRole("dialog", { name: "Scrapbook", exact: true });
    await expect(scrapbook).toBeVisible();
    await scrapbook.getByRole("button", { name: "Close", exact: true }).tap();
    await drawer.getByRole("button", { name: "Scrapbook", exact: true }).press("Escape");
    await expect(toggle).toBeFocused();
    await expect(drawer).toBeHidden();

    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.height, height: size.width });
    await expect(toggle).toBeInViewport();
    await toggle.tap();
    await expect(drawer.getByRole("button", { name: "Invite a friend" })).toBeVisible();
    await toggle.tap();
    await expect(drawer).toBeHidden();
  } finally {
    await context.close();
  }
});

test("a direct room invitation can open before the menu is expanded", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view: "flat" }, version: 4 })));
  await page.goto("/?s=MENUTEST&r=C");
  const invitation = page.getByRole("dialog", { name: "PictureChat invitation" });
  await expect(invitation).toBeVisible();
  await expect(page.locator("#side-menu")).toBeHidden();
  await invitation.getByRole("button", { name: "Cancel" }).click();
  const toggle = page.getByRole("button", { name: "Menu", exact: true });
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("private code reveal and feedback fit in a single mobile menu", async ({ browser, browserName, baseURL }) => {
  const context = await browser.newContext({
    ...(browserName === "webkit" ? devices["iPhone 15"] : devices["Pixel 7"]), baseURL,
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { view: "flat", hardware: { model: "phat" } } })));
    const code = "W".repeat(32);
    await page.goto(`/?s=${code}`);
    const toggle = page.getByRole("button", { name: "Menu", exact: true });
    expect((await toggle.boundingBox())!.y).toBeGreaterThan(page.viewportSize()!.height / 2);
    await toggle.tap();
    const models = page.getByRole("group", { name: "Console model" });
    await expect(models.getByRole("button")).toHaveText(["DualScreen", "DualScreen Lite", "DualScreen Camera", "DualScreen Camera XL"]);
    await expect(page.getByRole("button", { name: "Platinum Silver" })).toHaveCSS("background-image", /linear-gradient/);
    const session = page.locator(".session");
    const privateCode = page.getByTestId("session-code");
    await expect(privateCode).toHaveCount(0);
    await session.getByRole("button", { name: "Show private session code" }).scrollIntoViewIfNeeded();
    // The menu content scales in from 0.96; measure once it has settled.
    await settleConsoleMenu(page);
    const before = (await session.boundingBox())!.height;
    await session.getByRole("button", { name: "Show private session code" }).tap();
    await expect(privateCode).toHaveText(code);
    expect((await session.boundingBox())!.height).toBe(before);
    const label = (await session.getByText("Private session", { exact: true }).boundingBox())!;
    const readout = (await privateCode.boundingBox())!;
    expect(readout.x).toBeGreaterThan(label.x + label.width);
    expect(readout.y + readout.height / 2).toBeGreaterThan(label.y);
    expect(readout.y + readout.height / 2).toBeLessThan(label.y + label.height);
    const disclaimer = page.locator("#side-menu .disclaimer");
    const feedback = disclaimer.getByRole("button", { name: "Feedback", exact: true });
    await feedback.scrollIntoViewIfNeeded();
    const copy = (await disclaimer.locator(":scope > div").boundingBox())!;
    expect((await feedback.boundingBox())!.x).toBeGreaterThanOrEqual(copy.x + copy.width);
    await page.touchscreen.tap(2, 2);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  } finally {
    await context.close();
  }
});

test("the product link opens About with source, author and attribution links", async ({ page }) => {
  // About doesn't need the full 3D scene, which on a software renderer can block the page for seconds.
  await useLowGraphics(page);
  await page.goto("/");
  await openConsoleMenu(page);
  const about = page.getByRole("button", { name: "About DualScreen Space" });
  await about.press("Enter");
  const panel = page.getByRole("dialog", { name: "about." });
  await expect(panel.getByRole("heading", { name: "about." })).toBeFocused();
  await expect(panel.getByText("enjoy ☺", { exact: true })).toBeVisible();
  await expect(panel.getByRole("link", { name: "code", exact: true })).toHaveAttribute("href", "https://github.com/danielbuva/dualscreen-space");
  await expect(panel.getByRole("link", { name: "github", exact: true })).toHaveAttribute("href", "https://github.com/danielbuva");
  await expect(panel.getByRole("link", { name: "licences and attribution" })).toHaveAttribute("href", "/licenses/index.html");
  await page.keyboard.press("Escape");
  // Focus returns at once; the exit then finishes on the page's next free frames, which a busy
  // software-rendered page (Linux WebKit on CI) can delay well past the default 5 s.
  await expect(about).toBeFocused();
  await expect(panel).toBeHidden({ timeout: 20_000 });
});

test("flat layouts independently reorder screens and switch the visible single screen", async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("dualscreen:v1")) localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { view: "flat" } }));
  });
  await page.goto("/");
  const toggle = page.getByRole("button", { name: "Menu", exact: true });
  const top = page.getByTestId("flat-top");
  const bottom = page.getByTestId("flat-bottom");
  await toggle.click();
  const key = page.getByRole("button", { name: "Screen layout", exact: true });
  await key.click();
  const layout = page.getByRole("group", { name: "Flat screen layout" });
  await layout.getByRole("button", { name: "Side by side" }).click();
  expect((await bottom.boundingBox())!.x).toBeGreaterThan((await top.boundingBox())!.x);
  await layout.getByRole("button", { name: "Swap screen positions" }).click();
  expect((await bottom.boundingBox())!.x).toBeLessThan((await top.boundingBox())!.x);
  await layout.getByRole("button", { name: "Stacked" }).click();
  expect((await bottom.boundingBox())!.y).toBeLessThan((await top.boundingBox())!.y);
  await layout.getByRole("button", { name: "Single screen" }).click();
  await expect(top).toBeVisible();
  await expect(bottom).toBeHidden();
  await layout.getByRole("button", { name: "Show touch screen" }).click();
  await expect(bottom).toBeVisible();
  await expect(top).toBeHidden();
  await key.press("Escape");
  await expect(key).toBeFocused();
  await expect(layout).toBeHidden();
  await page.reload();
  await expect(bottom).toBeVisible();
  await expect(top).toBeHidden();
});

test("loading the model rack leaves the deck and power action available", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { view: "flat" } })));
  const requested = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  await page.route("**/MenuPreferences-*.js", async (route) => {
    requested.resolve();
    await response.promise;
    await route.continue();
  });
  await page.goto("/");
  try {
    await page.getByTestId("side-menu-toggle").click();
    await requested.promise;
    await expect(page.getByTestId("games-chip")).toBeVisible();
    const power = page.getByTestId("power-on");
    await expect(power).toBeVisible();
    await power.press("Enter");
    await expect(power).toHaveCount(0);
    await page.getByTestId("side-menu-toggle").click();
  } finally {
    response.resolve();
  }
  await expect(page.getByRole("group", { name: "Console model" })).toBeVisible();
  await page.getByTestId("games-chip").click();
  await expect(page.getByTestId("games-import")).toBeVisible();
});
