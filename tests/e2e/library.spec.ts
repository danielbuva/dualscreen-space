import { expect, test, type Page } from "@playwright/test";
import { syntheticNds } from "./fixtures";
import { openConsoleMenu, useLowGraphics } from "./helpers";

/** Boot to the system menu in flat view (deterministic, no WebGL needed). */
async function bootToMenu(page: Page, view: "flat" | "3d" = "flat") {
  await page.addInitScript((view) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { profile: { nickname: "Tester", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true }, view }, version: 4 }));
  }, view);
  await page.goto("/?s=LIBTEST");
  await page.waitForFunction(() => (window as any).__dualscreen);
  await page.evaluate(() => { const s = (window as any).__dualscreen.system; if (s.power === "off") s.powerOn(); s.launch("menu"); });
}

const SECRET_TITLE = "ZZSECRETGAME";

test("free homebrew can be opened by keyboard and links to separate download pages", async ({ page }) => {
  await bootToMenu(page);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").press("Enter");

  const cards = page.getByRole("dialog", { name: "Your game cards" });
  const catalog = cards.getByRole("region", { name: "Free homebrew" });
  await expect(catalog).toBeVisible();
  await catalog.getByText("Free homebrew", { exact: true }).press("Enter");
  await expect(catalog.getByText(/choose Import game/)).toBeVisible();
  await expect(catalog.getByRole("link", { name: /Get it: Pong/ })).toBeVisible();
  await expect(catalog.getByRole("link", { name: /Get Freedoom/ })).toBeVisible();

  const links = await catalog.getByRole("link").all();
  expect(links).toHaveLength(8);
  for (const link of links) {
    await expect(link).toHaveAttribute("href", /^https:\/\//);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /\bnoopener\b/);
    await expect(link).toHaveAttribute("rel", /\bnoreferrer\b/);
  }
  await expect(cards.getByTestId("games-import")).toBeVisible();
});

test("importing a game creates a card locally and never sends it over the network", async ({ page }) => {
  const outbound: string[] = [];
  page.on("request", (r) => outbound.push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`));
  page.on("websocket", (ws) => ws.on("framesent", (f) => outbound.push(String(f.payload))));
  await bootToMenu(page);

  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  const ownership = page.getByText("Import only game files (.nds or .gba) you have permission to use. Games and saves stay in this browser.");
  await expect(ownership).toBeVisible();
  await page.getByTestId("games-file").setInputFiles({ name: "my-private-file.nds", mimeType: "application/octet-stream", buffer: syntheticNds(SECRET_TITLE) });
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  await expect(page.getByTestId("games-card")).toContainText(SECRET_TITLE);
  await expect(ownership).toBeVisible();

  // Insert via the accessible path; the DS menu now shows the card.
  await page.getByTestId("games-insert").click();
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(SECRET_TITLE);

  // Refresh: the card is still physically in the slot (but nothing auto-starts).
  await page.reload();
  await page.waitForFunction(() => (window as any).__dualscreen);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(SECRET_TITLE);

  // Rename updates the card in the slot too.
  await page.getByRole("button", { name: SECRET_TITLE, exact: true }).press("Enter");
  const rename = page.getByRole("textbox", { name: `New name for ${SECRET_TITLE}`, exact: true });
  await expect(rename).toBeFocused();
  await rename.fill("Renamed card");
  await rename.press("Enter");
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe("Renamed card");

  // Eject empties the slot.
  await page.getByTestId("games-eject").click();
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge)).toBeNull();

  // Nothing about the library ever left the page.
  for (const line of outbound) {
    expect(line).not.toContain(SECRET_TITLE);
    expect(line).not.toContain("my-private-file");
    expect(line).not.toContain("Renamed card");
  }
});

test("malformed files are rejected with a message and create no card", async ({ page }) => {
  await bootToMenu(page);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  const bad = syntheticNds("BADCRC");
  bad.writeUInt16LE(bad.readUInt16LE(0x15e) ^ 0xffff, 0x15e);
  await page.getByTestId("games-file").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "bad.nds", mimeType: "application/octet-stream", buffer: bad },
  ]);
  await expect(page.locator(".games-notice")).toContainText("Couldn't import");
  await expect(page.getByTestId("games-card")).toHaveCount(0);
});

test("leaving a card’s More options by keyboard exposes Keep my library", async ({ page, browserName }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await bootToMenu(page);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").press("Enter");
  await page.getByTestId("games-file").setInputFiles({
    name: "local-card.nds", mimeType: "application/octet-stream", buffer: syntheticNds("LOCALCARD"),
  });

  const card = page.getByTestId("games-card");
  const more = card.locator("details");
  const summary = more.locator("summary");
  const keep = page.getByRole("button", { name: "Keep my library", exact: true });
  await expect(keep).toBeVisible();
  await summary.press("Enter");
  await expect(more).toHaveAttribute("open", "");

  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  for (const name of ["Export save", "Import save…", "Remove card"]) {
    await page.keyboard.press(tab);
    await expect(more.getByRole("button", { name, exact: true })).toBeFocused();
    await expect(more).toHaveAttribute("open", "");
    if (name === "Export save") {
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: "This game has no save yet." })).toBeVisible();
    }
  }

  await page.keyboard.press(tab);
  await expect(keep).toBeFocused();
  const center = await keep.evaluate(async (button) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const { x, y, width, height } = button.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return { hittable: hit === button, target: hit?.textContent?.trim(), x, y, width, height };
  });
  await testInfo.attach("keep-library-hit-target", { body: JSON.stringify(center), contentType: "application/json" });
  expect(center.hittable).toBe(true);
  await expect(more).not.toHaveAttribute("open", "");

  await summary.click();
  const selectingSave = page.waitForEvent("filechooser");
  await more.getByRole("button", { name: "Import save…", exact: true }).click();
  await (await selectingSave).setFiles([]);
});

test("importing the same file twice shares one game and its save", async ({ page }) => {
  await bootToMenu(page);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  const rom = syntheticNds("TWICE", "ZTW1", 256 * 1024, 7);
  await page.getByTestId("games-file").setInputFiles({ name: "a.nds", mimeType: "application/octet-stream", buffer: rom });
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  await page.getByTestId("games-file").setInputFiles({ name: "b.nds", mimeType: "application/octet-stream", buffer: rom });
  await expect(page.getByTestId("games-card")).toHaveCount(2);
  const ids: string[] = await page.evaluate(() => (window as any).__dualscreen.library.getState().cartridges.map((c: any) => c.gameId));
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(1);
});

test("in 3D, a second insert while a card is still moving doesn't take the slot from it", async ({ page }) => {
  test.setTimeout(120_000);
  await useLowGraphics(page);
  await bootToMenu(page, "3d");
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 60_000 });
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await page.getByTestId("games-file").setInputFiles([
    { name: "a.nds", mimeType: "application/octet-stream", buffer: syntheticNds("FIRSTCARD", "ZFC1", 256 * 1024, 1) },
    { name: "b.nds", mimeType: "application/octet-stream", buffer: syntheticNds("SECONDCARD", "ZSC1", 256 * 1024, 2) },
  ]);
  await expect(page.getByTestId("games-card")).toHaveCount(2, { timeout: 60_000 });
  const cards: { id: string; label: string }[] = await page.evaluate(() =>
    (window as any).__dualscreen.library.getState().cartridges.map((c: any) => ({ id: c.id, label: c.label })));
  const inserts = page.getByTestId("games-insert");
  await inserts.nth(0).click();
  await inserts.nth(1).click(); // while the first is still aligning or sliding in
  await expect(page.locator(".games-notice")).toContainText("Wait for the card", { timeout: 15_000 });
  // The slot ends up with the card the console shows: the first one.
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.library.getState().insertedId), { timeout: 60_000 }).toBe(cards[0].id);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.cartridgeId)).toBe(cards[0].id);

  // Replacing the seated card runs the full eject, return, and insertion sequence.
  await inserts.click();
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.library.getState().insertedId), { timeout: 60_000 }).toBe(cards[1].id);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.cartridgeId)).toBe(cards[1].id);
});

test("importing a save for the seated card is refused so the running game can't overwrite it", async ({ page }) => {
  await bootToMenu(page);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await page.getByTestId("games-file").setInputFiles({
    name: "seated.nds", mimeType: "application/octet-stream", buffer: syntheticNds("SEATEDCARD"),
  });
  const card = page.getByTestId("games-card");
  await card.getByTestId("games-insert").click();
  await expect(card.getByTestId("games-eject")).toBeVisible();
  await card.locator("summary").click();
  const selectingSave = page.waitForEvent("filechooser");
  await card.getByRole("button", { name: "Import save…", exact: true }).click();
  await (await selectingSave).setFiles({ name: "seated.sav", mimeType: "application/octet-stream", buffer: Buffer.alloc(512, 7) });
  await expect(page.locator(".games-notice")).toContainText("Take the card out before importing its save.");
  await expect(page.locator(".games-notice")).not.toContainText("Save imported.");
});
