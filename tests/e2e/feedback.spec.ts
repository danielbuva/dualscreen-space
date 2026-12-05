import { expect, test } from "@playwright/test";
import { openConsoleMenu, useShortTextSpacing } from "./helpers";

const privateValues = ["SECRETROOM", "Private Profile", "Secret game.nds", "secret stack details"];
const description = "The Power button loses focus after closing the settings dialog.";
const githubFeedback = process.env.VITE_GITHUB_FEEDBACK === "true";
const reportText = `DualScreen Space feedback

Bug report

${description}
`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({
      state: { view: "flat", profile: { nickname: "Private Profile", message: "secret stack details", configured: true, color: 3 } },
      version: 4,
    }));
    localStorage.setItem("private-game-test", "Secret game.nds");
  });
});

test("short Feedback reveals validation and the focused Description", async ({ page, browserName }) => {
  await useShortTextSpacing(page);
  await page.goto("/?s=SECRETROOM");
  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Feedback", exact: true });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  const field = dialog.getByRole("textbox", { name: "Description" });
  const diagnostics = dialog.getByRole("checkbox", { name: "Include diagnostics" });
  const copy = dialog.getByRole("button", { name: "Copy report" });
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await field.fill("!!!! ???? **** ,,,, ////");
  await page.keyboard.press(tab);
  await expect(diagnostics).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press(tab);
  await expect(dialog.getByRole("region", { name: "Diagnostic preview" })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(copy).toBeFocused();
  await page.keyboard.press("Enter");

  const error = dialog.getByRole("alert");
  await expect(error).toHaveText(/Write at least 20 characters, including 12 letters/);
  await expect(error).toHaveCSS("letter-spacing", "1.92px");
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 0.25 });
  await expect(field).toHaveAccessibleDescription(/including 12 letters/);

  await copy.press("Enter");
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(field).toBeFocused();
  await field.fill(description);
  await expect(error).toHaveCount(0);
  await expect(field).not.toHaveAttribute("aria-invalid");
});

test("private feedback stays local and uses the clipboard only on explicit copy", async ({ page, baseURL }) => {
  test.skip(githubFeedback, "The production launch package has no GitHub delivery affordance.");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (value: string) => { (window as any).__copiedReport = value; },
    } });
  });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/?s=SECRETROOM");
  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Feedback", exact: true });
  await expect(trigger).toBeVisible();
  expect(requests.some((url) => /FeedbackPanel-|\/api\/feedback/.test(url))).toBe(false);
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await expect(dialog.getByText(/Copy or download a text report/)).toBeVisible();
  await expect(dialog.getByLabel("Include diagnostics")).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: "Send feedback" })).toHaveCount(0);
  const copy = dialog.getByRole("button", { name: "Copy report" });
  const field = dialog.getByLabel("Description");
  const hint = "Write at least 20 characters, including 12 letters.";
  await expect(dialog.getByText(hint, { exact: true })).toBeVisible();
  await expect(field).toHaveAccessibleDescription(/Write at least 20 characters, including 12 letters/);
  await expect(copy).toBeDisabled();
  await field.fill("!!!! ???? **** ,,,, ////");
  await copy.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText(hint);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(/Leave out links/);
  await field.fill("The problem only happens with a fake file called Secret game.nds.");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await copy.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Leave out links");
  expect(await page.evaluate(() => (window as any).__copiedReport)).toBeUndefined();
  await field.fill(description);
  await expect(field).not.toHaveAttribute("aria-invalid");
  expect(await page.evaluate(() => (window as any).__copiedReport)).toBeUndefined();
  await copy.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText("Report copied.");
  expect(await page.evaluate(() => (window as any).__copiedReport)).toBe(reportText);
  expect(requests.every((url) => new URL(url).origin === new URL(baseURL!).origin)).toBe(true);
  expect(requests.some((url) => new URL(url).pathname.startsWith("/api/feedback"))).toBe(false);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("first open offline selects the report when clipboard is blocked and downloads exact text", async ({ context, page }) => {
  test.skip(githubFeedback, "Exercise the private launch package without any delivery affordance.");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async () => { throw new DOMException("Fixture blocks the clipboard", "NotAllowedError"); },
    } });
  });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/?s=SECRETROOM");
  await page.evaluate(() => navigator.serviceWorker.ready.then((registration) => registration.active!.state));
  expect(requests.some((url) => /FeedbackPanel-/.test(url))).toBe(false);
  await context.setOffline(true);
  const response = await page.reload();
  expect(response?.ok()).toBe(true);
  expect(response?.fromServiceWorker()).toBe(true);
  expect(await page.evaluate(() => fetch("/health", { cache: "no-store" }).then(() => true, () => false))).toBe(false);

  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await dialog.getByLabel("Description").fill(description);
  const diagnostics = dialog.getByLabel("Include diagnostics");
  await diagnostics.check();
  const approved = JSON.parse(await dialog.getByTestId("feedback-preview").innerText());
  const expected = reportText + "\nDiagnostics\n" + JSON.stringify(approved, null, 2) + "\n";
  await dialog.getByRole("button", { name: "Copy report" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Copy the selected report.");
  const selected = dialog.getByRole("textbox", { name: "Report text" });
  await expect(selected).toHaveValue(expected);
  await expect(selected).toBeFocused();
  await expect(selected).toBeInViewport({ ratio: 1 });
  expect(await selected.evaluate((element: HTMLTextAreaElement) =>
    element.value.slice(element.selectionStart, element.selectionEnd))).toBe(expected);
  for (const value of privateValues) expect(expected).not.toContain(value);

  const downloadText = async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download"), dialog.getByRole("button", { name: "Download report" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("dualscreen-space-feedback.txt");
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
  };
  expect(await downloadText()).toBe(expected);
  await expect(dialog.getByRole("status")).toHaveText("Report download started.");
  await diagnostics.uncheck();
  await expect(selected).toHaveCount(0);
  expect(await downloadText()).toBe(reportText);
  expect(requests.every((address) => {
    const url = new URL(address);
    return url.origin === new URL(page.url()).origin && !url.pathname.startsWith("/api/feedback");
  })).toBe(true);
});

test("GitHub feedback opt-in keeps local export when the relay is disabled", async ({ page }) => {
  test.skip(!githubFeedback, "Build with VITE_GITHUB_FEEDBACK=true to exercise hosted delivery.");
  await page.goto("/?s=SECRETROOM");
  const pending = page.waitForResponse((response) => response.url().endsWith("/api/feedback/prepare"));
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const prepared = await pending;
  expect(prepared.status()).toBe(503);
  expect(await prepared.json()).toEqual({ available: false, reason: "disabled" });
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await expect(dialog.getByText("Feedback is unavailable here.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Send feedback" })).toBeDisabled();
  await dialog.getByLabel("Description").fill(description);
  await expect(dialog.getByRole("button", { name: "Copy report" })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Download report" })).toBeEnabled();
});

test("the empty Feedback description boundary is visible across themes", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/?s=SECRETROOM");
  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Feedback", exact: true });
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  const field = dialog.getByRole("textbox", { name: "Description" });
  const samples = [];

  for (const theme of ["light", "dark", "oled"]) {
    await openConsoleMenu(page);
    const themeButton = page.getByRole("button", { name: "Theme", exact: true });
    await themeButton.click();
    await page.getByTestId(`appearance-${theme}`).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await themeButton.press("Escape");
    await trigger.press("Enter");
    await field.scrollIntoViewIfNeeded();
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(field).toBeEnabled();
    await expect(field).toHaveValue("");
    await expect(field).not.toBeFocused();

    const sample = await field.evaluate((textarea) => {
      const style = getComputedStyle(textarea);
      const dialogColor = getComputedStyle(textarea.closest("dialog")!).backgroundColor;
      const formColor = getComputedStyle(textarea.parentElement!).backgroundColor;
      const swatch = document.createElement("canvas");
      swatch.width = swatch.height = 1;
      const context = swatch.getContext("2d")!;
      const paint = (color: string) => { context.fillStyle = color; context.fillRect(0, 0, 1, 1); };
      const luminance = () => Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
        .map((value) => value / 255)
        .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
        .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
      paint(dialogColor);
      paint(formColor);
      const backdrop = luminance();
      // A translucent border is painted over the field fill when it extends to the border box.
      if (style.backgroundClip === "border-box") paint(style.backgroundColor);
      paint(style.borderTopColor);
      const border = luminance();
      return {
        borderColor: style.borderTopColor, borderWidth: parseFloat(style.borderTopWidth), dialogColor,
        ratio: (Math.max(backdrop, border) + 0.05) / (Math.min(backdrop, border) + 0.05),
      };
    });
    expect(sample.borderWidth).toBeGreaterThan(0);
    expect.soft(sample.ratio, `${theme} description boundary contrast`).toBeGreaterThanOrEqual(3);
    samples.push({ theme, ...sample });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  await testInfo.attach("feedback-description-boundary-contrast", { body: JSON.stringify(samples), contentType: "application/json" });
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`short Feedback keeps the focused Category below its header in ${colorScheme}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
    await page.goto("/?s=SECRETROOM");
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);

    await openConsoleMenu(page);
    const trigger = page.getByRole("button", { name: "Feedback", exact: true });
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Feedback" });
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await dialog.getByRole("checkbox", { name: "Include diagnostics" }).press("Space");
    await expect(dialog.getByTestId("feedback-preview")).toBeVisible();

    const previous = browserName === "webkit" && process.platform === "darwin" ? "Alt+Shift+Tab" : "Shift+Tab";
    await page.keyboard.press(previous);
    await expect(dialog.getByRole("textbox", { name: "Description" })).toBeFocused();
    await page.keyboard.press(previous);
    const category = dialog.getByRole("combobox", { name: "Category" });
    await expect(category).toBeFocused();
    await expect.poll(() => category.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const header = element.closest("dialog")!.querySelector("header")!.getBoundingClientRect();
      const center = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      return bounds.top >= header.bottom && center === element;
    })).toBe(true);

    await expect(close).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

for (const includeDiagnostics of [false, true]) {
  test(`GitHub feedback opt-in posts ${includeDiagnostics ? "only the approved diagnostic preview" : "no diagnostic data"}`, async ({ page }) => {
    test.skip(!githubFeedback, "Build with VITE_GITHUB_FEEDBACK=true to exercise hosted delivery.");
    await page.setViewportSize({ width: 390, height: 640 });
    let body: unknown;
    await page.route("**/api/feedback/prepare", (route) => route.fulfill({ json: { available: true, challenge: "fixture-challenge" } }));
    await page.route("**/api/feedback", (route) => {
      expect(route.request().headers().referer).toBeUndefined();
      body = route.request().postDataJSON();
      return route.fulfill({ json: { status: "submitted" } });
    });
    await page.goto("/?s=SECRETROOM");
    await openConsoleMenu(page);
    await page.getByRole("button", { name: "Feedback", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Feedback" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Description").fill(description);
    await expect(dialog.getByRole("button", { name: "Send feedback" })).toBeDisabled();
    let approved;
    if (includeDiagnostics) {
      await dialog.getByLabel("Include diagnostics").check();
      approved = JSON.parse(await dialog.getByTestId("feedback-preview").innerText());
      expect(approved).toMatchObject({ browser: expect.any(String), view: "flat", model: "lite" });
    }
    await dialog.getByLabel("I understand this report will be public.").check();
    await dialog.getByRole("button", { name: "Send feedback" }).click();
    await expect(dialog.getByText("Your report was sent to GitHub.")).toBeVisible();
    expect(body).toEqual({
      challenge: "fixture-challenge", website: "",
      report: { category: "bug", description, acknowledgePublic: true, ...(includeDiagnostics ? { diagnostics: approved } : {}) },
    });
    for (const value of privateValues) expect(JSON.stringify(body)).not.toContain(value);
  });
}
