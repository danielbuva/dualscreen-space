import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { openConsoleMenu, settleConsoleMenu, RawClient, stroke } from "./helpers";

async function joinedRoom(page: Page, baseURL: string, count: number, work: () => Promise<void>) {
  const session = "PEOPLE" + randomBytes(4).toString("hex").toUpperCase();
  const peers: RawClient[] = [];
  try {
    for (let i = 1; i <= count; i++) {
      const peer = await RawClient.connect(baseURL, session, `Guest ${i}`, i, randomBytes(32).toString("hex"));
      peers.push(peer);
      expect((await peer.join(0)).t).toBe("joined");
    }
    await page.addInitScript(() => {
      localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat" } }));
    });
    await page.goto(`/?s=${session}&r=A`);
    await page.getByRole("dialog", { name: "PictureChat invitation" }).getByRole("button", { name: "Join Room A" }).click();
    await expect(page.getByTestId("people-chip")).toHaveText(`Room A · ${count + 1}/16`);
    await work();
  } finally {
    peers.forEach((peer) => peer.close());
  }
}

const fullTab = (browserName: string) => browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
const panelFor = (page: Page) => page.getByRole("dialog", { name: "People in this room" });
const hitAt = (locator: Locator, fraction = 0.5) => locator.evaluate((element, fraction) => {
  const r = element.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height * fraction);
  if (element.contains(hit)) return "target";
  return hit?.closest(".people-panel") ? "people" : "other";
}, fraction);

async function firstCoveredPad(pads: Locator) {
  for (const pad of await pads.all()) {
    const covered = await pad.evaluate(element => {
      const box = element.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest(".side-menu") != null;
    });
    if (covered) return pad;
  }
  return undefined;
}

for (const { width, height } of [{ width: 320, height: 256 }, { width: 320, height: 568 }, { width: 568, height: 280 }]) {
  test(`People reveals keyboard-focused Flat pads at ${width}×${height}`, async ({ page, baseURL, browserName }, testInfo) => {
    await page.setViewportSize({ width, height });
    await joinedRoom(page, baseURL!, 1, async () => {
      await openConsoleMenu(page);
      const chip = page.getByTestId("people-chip");
      const panel = panelFor(page);
      const tab = fullTab(browserName);
      const pads = page.getByRole("group", { name: "Console buttons" }).getByRole("button");
      const hits = [];
      for (const direction of ["forward", "reverse"]) {
        const key = direction === "forward" ? tab : `Shift+${tab}`;
        await openConsoleMenu(page);
        if (await chip.getAttribute("aria-expanded") === "true") await chip.press("Enter");
        await chip.press("Enter");
        await expect(panel).toBeVisible();
        await settleConsoleMenu(page);
        const covered = await firstCoveredPad(pads);
        // At 256px tall the button row can already be clear of the menu.
        const pad = covered ?? pads.last();
        const whileOpen = await hitAt(pad);
        if (direction === "forward") {
          await page.keyboard.press(key);
          await expect(panel.getByRole("button", { name: "Mute", exact: true })).toBeFocused();
          await expect(panel).toBeVisible();
        }
        for (let i = 0; i < 36 && !(await pad.evaluate((pad) => pad === document.activeElement)); i++) {
          await page.keyboard.press(key);
        }
        await expect(pad).toBeFocused();
        if (covered) await expect(panel).toHaveCount(0);
        const whenFocused = await hitAt(pad);
        expect(whenFocused).toBe("target");
        hits.push({ direction, pad: await pad.getAttribute("aria-label"), whileOpen, whenFocused });
      }
      await testInfo.attach("people-pad-focus", {
        body: JSON.stringify({ viewport: { width, height }, hits }), contentType: "application/json",
      });
    });
  });
}

test("a real LCD stroke leaves People open", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await joinedRoom(page, baseURL!, 1, async () => {
    await openConsoleMenu(page);
    const chip = page.getByTestId("people-chip");
    await chip.press("Enter");
    await expect(panelFor(page)).toBeVisible();
    await page.waitForFunction(() => {
      const { app, system } = (window as any).__dualscreen;
      return app.mode === "chat" && !system.transitioning;
    });
    const inkedPixels = () => page.evaluate(() =>
      ((window as any).__dualscreen.app.composer.bitmap.px as Uint8Array).filter((pixel) => pixel > 0).length);
    const before = await inkedPixels();
    await stroke(page, [[30, 44], [50, 44]]);
    await expect.poll(inkedPixels).toBeGreaterThan(before);
    await expect(chip).toHaveAttribute("aria-expanded", "true");
  });
});

test("a full People roster exposes every action to Tab and wheel scrolling", async ({ page, baseURL, browserName }, testInfo) => {
  await page.setViewportSize({ width: 568, height: 280 });
  await joinedRoom(page, baseURL!, 15, async () => {
    await openConsoleMenu(page);
    const chip = page.getByTestId("people-chip");
    await chip.press("Enter");
    const panel = panelFor(page);
    const rows = panel.getByRole("listitem");
    await expect(rows).toHaveCount(15);
    await settleConsoleMenu(page);
    const actions = panel.getByRole("button");
    await expect(actions).toHaveCount(45);
    await panel.scrollIntoViewIfNeeded();
    const box = (await panel.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(8);
    expect(box.y + box.height).toBeLessThanOrEqual(280);
    const tab = fullTab(browserName);
    const scrollTop = () => panel.evaluate((element) => element.scrollTop);
    await page.keyboard.press(tab);
    const viewportFocused = await panel.evaluate((element) => element === document.activeElement);
    let pageDownScroll: number | undefined;
    if (viewportFocused) {
      // Firefox puts the native scroll viewport in the tab order before its buttons.
      expect(await panel.evaluate((element) => {
        const outline = getComputedStyle(element);
        return element.matches(":focus-visible") && outline.outlineStyle !== "none" && parseFloat(outline.outlineWidth) > 0;
      })).toBe(true);
      await page.keyboard.press("PageDown");
      await expect.poll(scrollTop).toBeGreaterThan(0);
      pageDownScroll = await scrollTop();
      await page.keyboard.press("PageUp");
      await expect.poll(scrollTop).toBe(0);
      await expect(panel).toBeFocused();
      await page.keyboard.press(tab);
    }
    for (let i = 0; i < 45; i++) {
      const action = actions.nth(i);
      await expect(action).toBeEnabled();
      await expect(action).toBeFocused();
      expect(await hitAt(action)).toBe("target");
      if (i < 44) await page.keyboard.press(tab);
    }
    expect(await scrollTop()).toBeGreaterThan(0);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -900);
    await expect.poll(scrollTop).toBe(0);
    await expect(rows.first()).toContainText("Guest 1");
    const firstMute = rows.first().getByRole("button", { name: "Mute", exact: true });
    expect(await hitAt(firstMute)).toBe("target");
    const muteBox = (await firstMute.boundingBox())!;
    await page.mouse.click(muteBox.x + muteBox.width / 2, muteBox.y + muteBox.height / 2);
    await expect(panel.getByRole("button", { name: "Unmute", exact: true })).toBeVisible();

    await page.mouse.wheel(0, 900);
    const lastRow = rows.last();
    await expect(lastRow).toContainText("Guest 15");
    const lastBlock = lastRow.getByRole("button", { name: "Block", exact: true });
    await expect.poll(() => hitAt(lastBlock)).toBe("target");
    const blockBox = (await lastBlock.boundingBox())!;
    await page.mouse.click(blockBox.x + blockBox.width / 2, blockBox.y + blockBox.height / 2);
    await expect(lastRow.getByRole("button", { name: "Unblock", exact: true })).toBeVisible();
    const lastReport = lastRow.getByRole("button", { name: "Report", exact: true });
    expect(await hitAt(lastReport)).toBe("target");
    const reportBox = (await lastReport.boundingBox())!;
    const prompt = page.waitForEvent("dialog");
    page.once("dialog", (dialog) => { void dialog.dismiss(); });
    await page.mouse.click(reportBox.x + reportBox.width / 2, reportBox.y + reportBox.height / 2);
    expect((await prompt).message()).toContain("Report Guest 15");
    await testInfo.attach("people-roster-focus", {
      body: JSON.stringify({ viewportFocused, pageDownScroll, focusedActions: 45, panelTop: box.y, panelHeight: box.height }),
      contentType: "application/json",
    });
  });
});
