import { expect, test, type Page } from "./test";
import { HOME_SCREEN_HINT_KEY } from "../../client/src/device/keys";
import { openConsoleMenu, useShortTextSpacing } from "./helpers";

const iphoneSafari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const desktopSafari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const iphoneChrome = iphoneSafari.replace("Version/18.6", "CriOS/145.0.0.0");

async function simulateSafari(page: Page, userAgent: string, touches: number, standalone = false, displayMode = false) {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 256 });
  await page.addInitScript(({ userAgent, touches, standalone, displayMode }) => {
    Object.defineProperties(navigator, {
      userAgent: { value: userAgent }, maxTouchPoints: { value: touches }, standalone: { value: standalone },
    });
    if (displayMode) {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query) => query === "(display-mode: standalone)"
        ? { matches: true } as MediaQueryList : matchMedia(query);
    }
  }, { userAgent, touches, standalone, displayMode });
  await page.goto("/?s=SAFARITIP");
  await expect(page.getByTestId("side-menu-toggle")).toBeVisible();
  await page.clock.fastForward(3_000);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("dualscreen:v1")) {
      localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat" } }));
    }
  });
});

test("the simulated Safari iPhone Home Screen tip dismisses once and stays dismissed after reload", async ({ page }) => {
  await simulateSafari(page, iphoneSafari, 5);
  const tip = page.getByRole("dialog", { name: "Home Screen tip" });
  await expect(tip.getByText("Add to Home Screen to keep your console saved", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(tip.getByText("In Safari, open Share and choose Add to Home Screen.")).toBeVisible();
  const dismiss = tip.getByRole("button", { name: "Dismiss tip" });
  await expect(dismiss).toBeInViewport({ ratio: 1 });
  await dismiss.press("Enter");
  await expect(tip).toHaveCount(0);
  await expect(page.getByTestId("side-menu-toggle")).toBeFocused();
  expect(await page.evaluate((key) => localStorage.getItem(key), HOME_SCREEN_HINT_KEY)).toBe("1");
  await page.reload();
  await expect(page.getByTestId("side-menu-toggle")).toBeVisible();
  await page.clock.fastForward(3_000);
  await expect(tip).toHaveCount(0);
});

test("the simulated touch iPad Safari tab with a desktop user agent gets a single tip", async ({ page }) => {
  await simulateSafari(page, desktopSafari, 5);
  const tip = page.getByRole("dialog", { name: "Home Screen tip" });
  await expect(tip).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("side-menu-toggle")).toBeVisible();
  await page.clock.fastForward(3_000);
  await expect(tip).toHaveCount(0);
});

for (const variant of [
  { name: "standalone", agent: iphoneSafari, touches: 5, standalone: true },
  { name: "standalone display mode", agent: iphoneSafari, touches: 5, displayMode: true },
  { name: "desktop Safari", agent: desktopSafari, touches: 0 },
  { name: "Chrome on iPhone", agent: iphoneChrome, touches: 5 },
]) {
  test(`the Home Screen tip stays hidden in simulated ${variant.name}`, async ({ page }) => {
    await simulateSafari(page, variant.agent, variant.touches, variant.standalone, variant.displayMode);
    await expect(page.getByRole("dialog", { name: "Home Screen tip" })).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), HOME_SCREEN_HINT_KEY)).toBeNull();
  });
}

for (const outcome of ["denied", "rejected", "unavailable", "granted"] as const) {
  test(`device storage ${outcome} offers the appropriate Games action`, async ({ page }) => {
    if (outcome === "denied") await useShortTextSpacing(page);
    await page.addInitScript((outcome) => {
      let persisted = false;
      (window as any).persistenceRequests = 0;
      const storage = navigator.storage;
      Object.defineProperty(navigator, "storage", { value: storage });
      Object.defineProperties(storage, {
        estimate: { value: async () => {
          if (outcome === "rejected") throw new DOMException("Estimate unavailable", "SecurityError");
          return { usage: 12, quota: 5000 };
        } },
        persisted: { value: async () => persisted },
        persist: { value: outcome === "unavailable" ? undefined : async () => {
          (window as any).persistenceRequests++;
          if (outcome === "rejected") throw new DOMException("Persistence unavailable", "SecurityError");
          persisted = outcome === "granted";
          return persisted;
        } },
      });
    }, outcome);
    await page.goto("/?s=BACKUPTIP");
    await openConsoleMenu(page);
    await page.getByTestId("games-chip").press("Enter");
    const games = page.getByRole("dialog", { name: "Your game cards" });
    const keep = games.getByRole("button", { name: "Keep my library" });
    const backup = games.getByRole("button", { name: "Back up device data" });
    const requests = () => page.evaluate(() => (window as any).persistenceRequests);
    if (outcome === "unavailable") {
      await expect(backup).toBeVisible();
      await expect(keep).toHaveCount(0);
      expect(await requests()).toBe(0);
    } else {
      await expect(keep).toBeVisible();
      await expect(backup).toHaveCount(0);
      expect(await requests()).toBe(0);
      await keep.press("Enter");
      await expect.poll(requests).toBe(1);
    }

    if (outcome === "granted") {
      await expect(games.getByText("Kept by the browser.")).toBeVisible();
      await expect(backup).toHaveCount(0);
      return;
    }

    await expect(games.getByRole("status").filter({ hasText: "Keep a backup" })).toContainText("Keep a backup to restore it.");
    if (outcome === "denied") {
      await backup.scrollIntoViewIfNeeded();
      await expect(backup).toBeInViewport({ ratio: 1 });
    }
    await backup.press("Enter");
    const data = page.getByRole("dialog", { name: "Device data" });
    const section = data.getByRole("region", { name: "Back up this device" });
    await section.getByRole("button", { name: "Prepare backup" }).press("Enter");
    await expect(section.getByRole("link", { name: "Download backup" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(backup).toBeFocused();
  });
}
