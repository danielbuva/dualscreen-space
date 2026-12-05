import { expect, test } from "@playwright/test";
import { openConsoleMenu } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({
    version: 5, state: { view: "flat" },
  })));
  await page.goto("/?s=MOTION23");
});

test("an interrupted workspace returns from its painted geometry and restores its key", async ({ page }) => {
  await openConsoleMenu(page);
  const key = page.getByRole("button", { name: "Theme", exact: true });
  const plate = page.locator(".menu-plate");
  const result = await plate.evaluate(async (element) => {
    const theme = [...document.querySelectorAll<HTMLButtonElement>(".menu-key")]
      .find(button => button.textContent === "Theme")!;
    theme.click();
    await Promise.resolve();
    const fold = element.getAnimations()[0];
    fold.pause();
    fold.currentTime = 91;
    const advancing = element.getBoundingClientRect();
    fold.currentTime = 90;
    const visible = element.getBoundingClientRect();
    theme.click();
    await Promise.resolve();
    const reverse = element.getAnimations()[0];
    reverse.pause();
    reverse.currentTime = 0;
    const returned = element.getBoundingClientRect();
    reverse.currentTime = 1;
    const continuing = element.getBoundingClientRect();
    reverse.play();
    return {
      delta: [visible.x - returned.x, visible.y - returned.y, visible.width - returned.width, visible.height - returned.height],
      initialDirection: Math.sign(advancing.height - visible.height),
      reverseDirection: Math.sign(continuing.height - returned.height),
      duration: reverse.effect?.getTiming().duration,
    };
  });
  for (const delta of result.delta) expect(delta).toBeCloseTo(0, 1);
  expect(result.initialDirection).not.toBe(0);
  expect(result.reverseDirection).toBe(result.initialDirection);
  expect(result.duration).toBe(540);
  await expect(key).toBeFocused();
  await expect(page.getByRole("radiogroup", { name: "Appearance" })).toBeHidden();
  await key.press("Escape");
  await expect(page.locator(".menu-motion")).toHaveJSProperty("inert", true);
  await expect(page.getByTestId("side-menu-toggle")).toBeFocused();
});

test("arrow keys reach all four visible models and reduced motion skips geometric travel", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openConsoleMenu(page);
  const models = page.getByRole("group", { name: "Console model" }).getByRole("button");
  await expect(models).toHaveCount(4);
  for (let i = 0; i < 4; i++) await expect(models.nth(i)).toBeInViewport();
  await models.first().press("ArrowRight");
  await expect(models.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(models.nth(2)).toHaveAttribute("aria-pressed", "true");

  const theme = page.getByRole("button", { name: "Theme", exact: true });
  await theme.press("Enter");
  await expect(theme).toBeFocused();
  await expect(page.locator(".menu-plate")).toHaveCSS("transform", "none");
  await expect(page.getByRole("radiogroup", { name: "Appearance" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(theme).toBeFocused();
  await expect(models.first()).toBeVisible();
});

test("modal exit stays in the top layer while immediately releasing focus", async ({ page }) => {
  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Invite a friend" });
  await trigger.press("Enter");
  const dialog = page.locator("dialog.invite-panel");
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate(el => getComputedStyle(el).getPropertyValue("--modal-rise"))).toBe("10px");
  const exit = await dialog.evaluate((element: HTMLDialogElement) => {
    element.querySelector<HTMLButtonElement>("header button")!.click();
    const state = element.dataset.state;
    const passThrough = !element.matches(":modal") && element.matches(":popover-open") && element.inert;
    (document.activeElement as HTMLButtonElement).click();
    return { state, passThrough, reopened: element.matches(":modal") && !element.inert };
  });
  expect(exit).toEqual({ state: "closing", passThrough: true, reopened: true });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
