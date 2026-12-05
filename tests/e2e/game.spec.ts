import { closeConsoleMenu, openConsoleMenu, settleConsoleMenu } from "./helpers";
import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { SaveHead, StoredSave } from "../../client/src/library/backend";
import type { GameLibrary } from "../../client/src/library/types";
import { advanceTestRom } from "../fixtures/advance";

/**
 * The authentic flow on our own homebrew test ROM (tests/fixtures/roms,
 * zlib): import → card → insert → menu → launch → play on the console's
 * screens → saves persist across refresh, tab closure, eject and power off.
 * Cell layout of the ROM: tests/fixtures/roms/LAYOUT.md.
 */
const ROM = fileURLToPath(new URL("../fixtures/roms/dist/dual-screen-input.nds", import.meta.url));
const LABEL = "PCTDUALSCRN";

async function boot(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { profile: { nickname: "Tester", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true }, view: "flat", model: "lite" }, version: 4 }));
  });
  await page.goto("/?s=GAMETEST");
  await page.waitForFunction(() => (window as any).__dualscreen);
  await page.evaluate(() => {
    const s = (window as any).__dualscreen.system;
    if (s.power === "off") s.powerOn();
    s.launch("menu");
  });
}

async function importAndInsert(page: Page) {
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await page.getByTestId("games-file").setInputFiles(ROM);
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  await page.getByTestId("games-insert").click();
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(LABEL);
  await closeConsoleMenu(page);
  await settleConsoleMenu(page);
}

/** Tap the game card item in the system menu, as a user would. */
async function launchFromMenu(page: Page) {
  await page.waitForFunction(() => {
    const { system } = (window as any).__dualscreen;
    return system.activeAppId === "menu" && !system.transitioning;
  });
  await page.evaluate(() => {
    const s = (window as any).__dualscreen.system;
    s.touch({ phase: "down", x: 128, y: 30 });
    s.touch({ phase: "up", x: 128, y: 30 });
  });
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.state?.phase), { timeout: 20_000 }).toBe("running");
  // The console ignores input during the menu's fade-in, like the firmware.
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.transitioning)).toBe(false);
}

test("Advance cartridges fetch their core at launch and reopen offline", async ({ context, page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await boot(page);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await boot(page);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await openConsoleMenu(page);
  await page.getByTestId("console-model-dsi").click();
  await page.getByTestId("games-chip").click();
  await expect(page.getByTestId("games-file")).toHaveAttribute("accept", /\.nds,\.gba/);
  await page.getByTestId("games-file").setInputFiles({
    name: "advance.gba", mimeType: "application/octet-stream", buffer: Buffer.from(advanceTestRom()),
  });
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  await page.getByTestId("games-insert").click();
  await expect(page.getByText(/Advance cartridges fit the lower slot/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__dualscreen.system.cartridge)).toBeNull();

  await openConsoleMenu(page);
  await page.getByTestId("console-model-lite").click();
  await page.getByTestId("games-chip").click();
  await page.getByTestId("games-insert").click();
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe("Advance Test");
  expect(requests.filter((path) => path.startsWith("/cores/mgba/"))).toEqual([]);
  await closeConsoleMenu(page);
  await launchFromMenu(page);
  expect(requests).toContain("/cores/mgba/mgba.wasm");
  await page.evaluate(() => (window as any).__dualscreen.system.button("L", true));
  await expect.poll(() => page.evaluate(() => {
    const { screens } = (window as any).__dualscreen.system;
    const [r, g, b] = screens.top.ctx.getImageData(8, 16, 1, 1).data;
    return r === 255 && g === 0 && b === 0;
  })).toBe(true);
  await page.evaluate(() => (window as any).__dualscreen.system.button("L", false));

  await expect.poll(() => page.evaluate(async () => {
    const assets = await Promise.all(["/cores/mgba/mgba.mjs", "/cores/mgba/mgba.wasm"].map((path) => caches.match(path)));
    return assets.every(Boolean);
  })).toBe(true);
  await context.setOffline(true);
  await boot(page);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe("Advance Test");
  await closeConsoleMenu(page);
  await launchFromMenu(page);
});

/** Read fixture cells straight from the console's own screen canvases. */
async function cells(page: Page) {
  return page.evaluate(() => {
    const s = (window as any).__dualscreen.system;
    const px = (screen: "top" | "bottom") => s.screens[screen].ctx.getImageData(0, 0, 256, 192).data as Uint8ClampedArray;
    const top = px("top");
    const bottom = px("bottom");
    const at = (d: Uint8ClampedArray, col: number, row: number) => (((row * 16 + 8) * 256) + col * 16 + 8) * 4;
    const on = (d: Uint8ClampedArray, col: number, row: number) => { const i = at(d, col, row); return Math.max(d[i], d[i + 1], d[i + 2]) > 128; };
    const green = (d: Uint8ClampedArray, col: number, row: number) => { const i = at(d, col, row); return d[i + 1] > 160 && d[i] < 96 && d[i + 2] < 96; };
    const blue = (d: Uint8ClampedArray, col: number, row: number) => { const i = at(d, col, row); return d[i + 2] > 160 && d[i] < 96 && d[i + 1] < 96; };
    const red = (d: Uint8ClampedArray, col: number, row: number) => { const i = at(d, col, row); return d[i] > 160 && d[i + 1] < 96 && d[i + 2] < 96; };
    const num = (d: Uint8ClampedArray, row: number, col0: number, bits: number) => { let v = 0; for (let b = 0; b < bits; b++) v = (v << 1) | (on(d, col0 + b, row) ? 1 : 0); return v; };
    return {
      frame: num(top, 8, 0, 16),
      aHeld: green(bottom, 0, 0),
      bHeld: green(bottom, 1, 0),
      touchDown: green(bottom, 12, 0),
      lidClosed: green(bottom, 13, 0),
      touchX: num(bottom, 1, 0, 8),
      touchY: num(bottom, 1, 8, 8),
      saveCounter: num(bottom, 2, 0, 16),
      saveAtBoot: green(bottom, 0, 3) ? "valid" : blue(bottom, 0, 3) ? "blank" : red(bottom, 0, 3) ? "corrupt" : "other",
    };
  });
}

async function pressA(page: Page, times: number) {
  for (let i = 0; i < times; i++) {
    await page.evaluate(() => (window as any).__dualscreen.system.button("A", true));
    await expect.poll(async () => (await cells(page)).aHeld).toBe(true);
    await page.evaluate(() => (window as any).__dualscreen.system.button("A", false));
    await expect.poll(async () => (await cells(page)).aHeld).toBe(false);
  }
}

async function storedSave(page: Page) {
  return page.evaluate(async () => {
    const app = (window as any).__dualscreen;
    const gameId = app.library.getState().cartridges[0]?.gameId;
    if (!gameId) return null;
    const library: GameLibrary = app.getLibrary();
    const rec = await library.readSave(gameId);
    if (!rec) return null;
    const d: Uint8Array = rec.data;
    // "PCT1" + u32 LE counter at offset 0.
    const valid = d[0] === 0x50 && d[1] === 0x43 && d[2] === 0x54 && d[3] === 0x31;
    const counter = valid ? new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(4, true) : -1;
    return { gameId: rec.gameId, generation: rec.generation, counter };
  });
}

async function storedSaveCounter(page: Page) {
  return (await storedSave(page))?.counter ?? null;
}

type PendingSave = {
  priorCounter: number | null;
  release(): void;
  result: Promise<{ generation: number; counter: number; checksum: string }>;
};

async function startConcurrentSave(page: Page, gameId: string, counter: number) {
  await page.evaluate(async ({ gameId, counter }) => {
    const library: GameLibrary = (window as any).__dualscreen.getLibrary();
    const original = await library.readSave(gameId);
    if (!original) throw new Error("Missing committed homebrew save");
    const data = original.data.slice();
    new DataView(data.buffer).setUint32(4, counter, true);
    const digest = crypto.subtle.digest;
    const expected = await digest.call(crypto.subtle, "SHA-256", data);
    const checksum = Array.from(new Uint8Array(expected), (byte) => byte.toString(16).padStart(2, "0")).join("");
    let release!: () => void;
    let priorCounter: number | null = null;
    const pause = new Promise<void>((resolve) => { release = resolve; });
    // Wait at each tab's first checksum, after the real read transaction and before
    // either tab can start a write. Every digest and IndexedDB operation stays native.
    crypto.subtle.digest = async function (algorithm, bytes) {
      crypto.subtle.digest = digest;
      if (bytes instanceof Uint8Array) {
        priorCounter = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
      }
      await pause;
      return digest.call(crypto.subtle, algorithm, bytes);
    };
    const pending: PendingSave = {
      get priorCounter() { return priorCounter; },
      release,
      result: library.writeSave(gameId, data).then((save) => ({ generation: save.generation, counter, checksum })),
    };
    (window as any).__pendingSave = pending;
  }, { gameId, counter });
}

async function corruptCurrentSave(page: Page, gameId: string) {
  return page.evaluate(async (gameId) => {
    const read = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const database = await read(indexedDB.open("dualscreen-library"));
    try {
      const tx = database.transaction(["saveHeads", "saves"], "readwrite");
      const complete = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      void complete.catch(() => {});
      const head: SaveHead = await read(tx.objectStore("saveHeads").get(gameId));
      if (!head?.previous) throw new Error("Missing current or previous save key");
      const saves = tx.objectStore("saves");
      const [current, previous, keys]: [StoredSave, StoredSave, IDBValidKey[]] = await Promise.all([
        read(saves.get(head.current)), read(saves.get(head.previous)), read(saves.getAllKeys()),
      ]);
      const snapshot = (record: StoredSave) => ({ ...record, data: Array.from(record.data) });
      const result = { head, current: snapshot(current), previous: snapshot(previous), keys };
      current.data[0] ^= 0xff;
      // Retain the recorded checksum so recovery must reject this payload.
      await read(saves.put(current, head.current));
      await complete;
      return result;
    } finally {
      database.close();
    }
  }, gameId);
}

test.describe("native games", () => {
  test.skip(({ baseURL }) => !baseURL, "needs the app server");

  test("Controls keeps keyboard focus above the Flat buttons and returns to Games", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await boot(page);
    await openConsoleMenu(page);
    const games = page.getByTestId("games-chip");
    await games.press("Enter");
    const trigger = page.getByRole("button", { name: "Keybinds", exact: true });
    await trigger.press("Enter");
    const controls = page.getByRole("dialog", { name: "Keybinds", exact: true });
    await expect(controls.getByRole("heading")).toBeFocused();
    await expect(controls.getByRole("button", { name: "Reset to defaults" })).toBeAttached();
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Shift+Tab");
      // A browser may visit its own chrome between the two ends of a native dialog.
      expect(await controls.evaluate(dialog => document.activeElement === document.body || dialog.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(games).toBeFocused();
    await expect(games).toHaveAttribute("aria-expanded", "false");
  });

  test("keyboard remapping reaches the game, preserves a held input, and survives reload", async ({ page }) => {
    const controlsDownloads: string[] = [];
    page.on("request", (request) => {
      if (/\/assets\/Controls-[^/]+\.js$/.test(new URL(request.url()).pathname)) controlsDownloads.push(request.url());
    });
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);

    await openConsoleMenu(page);
    const chip = page.getByTestId("games-chip");
    const openControls = page.getByRole("button", { name: "Keybinds", exact: true });
    const controls = page.getByRole("dialog", { name: "Keybinds" });
    const keyA = (key: string) => controls.getByRole("button", { name: `Keyboard A, ${key}`, exact: true });
    const heldA = async () => (await cells(page)).aHeld;

    await page.keyboard.down("x");
    await expect.poll(heldA).toBe(true);
    await chip.click();
    expect(controlsDownloads).toEqual([]);
    await openControls.press("Enter");
    await expect(controls.getByRole("heading")).toBeFocused();
    expect(controlsDownloads).toHaveLength(1);
    await keyA("X").click();
    await page.keyboard.press("Escape");
    await expect(keyA("X")).toBeFocused();
    await keyA("X").press("Enter");
    await page.keyboard.press("Tab");
    await expect(keyA("X")).toHaveAttribute("aria-pressed", "false");
    await keyA("X").press("Enter");
    await page.keyboard.press("z");
    await expect(keyA("Z")).toBeFocused();
    await expect(controls.getByRole("button", { name: "Keyboard B, X", exact: true })).toBeVisible();
    expect(await heldA()).toBe(true);
    await page.keyboard.up("x");
    await expect.poll(heldA).toBe(false);

    await keyA("Z").click();
    await page.keyboard.press("k");
    await expect(keyA("K")).toBeFocused();
    await controls.getByLabel("Controller A", { exact: true }).selectOption("0");
    await expect(controls.getByLabel("Controller B", { exact: true })).toHaveValue("1");
    await controls.getByRole("button", { name: "Back to game cards" }).click();
    await expect(openControls).toBeFocused();
    await openControls.press("Escape");
    await expect(chip).toBeFocused();
    await page.keyboard.down("x");
    await expect.poll(async () => (await cells(page)).bHeld).toBe(true);
    expect(await heldA()).toBe(false);
    await page.keyboard.up("x");
    await page.keyboard.down("k");
    await expect.poll(heldA).toBe(true);
    await page.keyboard.up("k");
    await expect.poll(heldA).toBe(false);

    await boot(page);
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(LABEL);
    await launchFromMenu(page);
    await page.keyboard.down("k");
    await expect.poll(heldA).toBe(true);
    await page.keyboard.up("k");
    await expect.poll(heldA).toBe(false);
    await openConsoleMenu(page);
    await chip.click();
    await openControls.click();
    await expect(keyA("K")).toBeVisible();
    await expect(controls.getByLabel("Controller A", { exact: true })).toHaveValue("0");
    await controls.getByRole("button", { name: "Reset to defaults" }).click();
    await expect(keyA("X")).toBeVisible();
    await expect(controls.getByLabel("Controller A", { exact: true })).toHaveValue("1");
    await controls.getByRole("button", { name: "Back to game cards" }).click();
    await chip.click();
    await page.keyboard.down("x");
    await expect.poll(heldA).toBe(true);
    await page.keyboard.up("x");
    await expect.poll(heldA).toBe(false);

    await closeConsoleMenu(page);
    await page.getByRole("button", { name: "A", exact: true }).hover();
    await page.mouse.down();
    await expect.poll(heldA).toBe(true);
    await page.mouse.up();
    await expect.poll(heldA).toBe(false);
  });

  test("a played game starts again offline after a full reload", async ({ context, page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    await pressA(page, 1);
    await expect.poll(() => storedSaveCounter(page)).toBe(1);
    await expect.poll(() => page.evaluate(async () => {
      const name = (await caches.keys()).find((key) => key.startsWith("dualscreen:offline:"));
      if (!name) return false;
      const paths = (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname);
      return paths.some((path) => /\/cores\/melonds\/melonds(?:-simd)?\.wasm$/.test(path))
        && paths.some((path) => /\/cores\/melonds\/melonds(?:-simd)?\.mjs$/.test(path))
        && paths.some((path) => /\/audio\.worklet-[\w-]+\.js$/.test(path));
    })).toBe(true);

    await context.setOffline(true);
    await boot(page);
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(LABEL);
    await launchFromMenu(page);
    await expect.poll(async () => (await cells(page)).saveCounter).toBe(1);
    await pressA(page, 1);
    await expect.poll(() => storedSaveCounter(page)).toBe(2);
  });

  test("import → insert → launch → play on the console screens → save survives refresh", async ({ page }) => {
    const outbound: string[] = [];
    page.on("request", (r) => outbound.push(`${r.method()} ${new URL(r.url()).pathname} ${r.postData() ?? ""}`));
    page.on("websocket", (ws) => ws.on("framesent", (f) => outbound.push(String(f.payload))));

    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);

    // Wait for the ROM's bottom-screen boot marker before sampling its top-screen counter.
    await expect.poll(async () => (await cells(page)).saveAtBoot, { timeout: 10_000 }).toBe("blank");
    const f0 = (await cells(page)).frame;
    await expect.poll(async () => (await cells(page)).frame, { timeout: 10_000 }).not.toBe(f0);

    // Touch reaches the game at the right coordinates.
    await page.evaluate(() => (window as any).__dualscreen.system.touch({ phase: "down", x: 100, y: 60 }));
    await expect.poll(async () => { const c = await cells(page); return c.touchDown && c.touchX === 100 && c.touchY === 60; }).toBe(true);
    await page.evaluate(() => (window as any).__dualscreen.system.touch({ phase: "up", x: 100, y: 60 }));
    await expect.poll(async () => (await cells(page)).touchDown).toBe(false);

    // Buttons: each A press makes the ROM write its save.
    await pressA(page, 3);
    await expect.poll(async () => (await cells(page)).saveCounter).toBe(3);
    await expect.poll(() => storedSaveCounter(page), { timeout: 10_000 }).toBe(3);

    // Refresh: the card is still in the slot; launching it restores the save.
    await page.reload();
    await page.waitForFunction(() => (window as any).__dualscreen);
    await page.evaluate(() => { const s = (window as any).__dualscreen.system; if (s.power === "off") s.powerOn(); s.launch("menu"); });
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(LABEL);
    await launchFromMenu(page);
    await expect.poll(async () => (await cells(page)).saveAtBoot, { timeout: 10_000 }).toBe("valid");
    expect((await cells(page)).saveCounter).toBe(3);

    // Only the core's own static files were fetched; nothing about the game left the page.
    for (const line of outbound) {
      expect(line).not.toContain(LABEL);
      expect(line).not.toContain("dual-screen-input");
      expect(line.startsWith("POST") || line.startsWith("PUT")).toBe(false);
    }
  });

  test("a committed game save survives closing its playing tab", async ({ context, page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    await pressA(page, 1);
    await expect.poll(() => storedSave(page)).toMatchObject({ counter: 1, generation: 1 });
    const committed = await storedSave(page);
    expect(await page.evaluate(() => (window as any).__dualscreen.app.state.phase)).toBe("running");
    // Close the tab directly, with no in-app power-off, save flush or eject.
    await page.close({ runBeforeUnload: false });

    const reopened = await context.newPage();
    await boot(reopened);
    await expect.poll(() => storedSave(reopened)).toEqual(committed);
    await expect.poll(() => reopened.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(LABEL);
    await launchFromMenu(reopened);
    await expect.poll(() => cells(reopened)).toMatchObject({ saveAtBoot: "valid", saveCounter: 1 });
  });

  test("concurrent saves from two tabs keep both committed versions and recover the previous one", async ({ context, page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    await pressA(page, 1);
    await expect.poll(() => storedSave(page)).toMatchObject({ counter: 1, generation: 1 });
    const initial = await storedSave(page);
    expect(initial).not.toBeNull();
    const gameId = initial!.gameId;

    const other = await context.newPage();
    await boot(other);
    const tabs = [page, other];
    await Promise.all(tabs.map((tab, i) => startConcurrentSave(tab, gameId, 2 + i)));
    await expect.poll(() => Promise.all(tabs.map((tab) =>
      tab.evaluate(() => ((window as any).__pendingSave as PendingSave).priorCounter),
    ))).toEqual([1, 1]);
    await Promise.all(tabs.map((tab) => tab.evaluate(() => ((window as any).__pendingSave as PendingSave).release())));
    const writes = await Promise.all(tabs.map((tab) =>
      tab.evaluate(() => ((window as any).__pendingSave as PendingSave).result),
    ));
    const [older, newer] = writes.sort((left, right) => left.generation - right.generation);
    expect([older.generation, newer.generation]).toEqual([2, 3]);
    await page.close({ runBeforeUnload: false });

    const { head, current, previous, keys } = await corruptCurrentSave(other, gameId);
    expect(head.generation).toBe(newer.generation);
    expect(head.current).not.toBe(head.previous);
    expect(keys).toHaveLength(2);
    expect(keys).toEqual(expect.arrayContaining([head.current, head.previous]));
    for (const [stored, written] of [[current, newer], [previous, older]] as const) {
      const data = Buffer.from(stored.data);
      expect(stored.gameId).toBe(gameId);
      expect(stored.generation).toBe(written.generation);
      expect(data.toString("ascii", 0, 4)).toBe("PCT1");
      expect(data.readUInt32LE(4)).toBe(written.counter);
      expect(stored.checksum).toBe(written.checksum);
      expect(createHash("sha256").update(data).digest("hex")).toBe(written.checksum);
    }
    await expect.poll(() => storedSave(other)).toEqual({ gameId, generation: older.generation, counter: older.counter });
    await expect.poll(() => other.evaluate(() => (window as any).__dualscreen.system.cartridge?.label)).toBe(LABEL);
    await launchFromMenu(other);
    await expect.poll(() => cells(other)).toMatchObject({ saveAtBoot: "valid", saveCounter: older.counter });
  });

  test("pulling the card mid-game flushes the save, then shows the hardware error", async ({ page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    await pressA(page, 2);
    await expect.poll(async () => (await cells(page)).saveCounter).toBe(2);
    // Eject immediately, before the periodic save poll could run.
    await openConsoleMenu(page);
    await page.getByTestId("games-chip").click();
    await page.getByTestId("games-eject").click();
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.activeAppId)).toBe("card-error");
    await expect.poll(() => storedSaveCounter(page)).toBe(2);
  });

  test("power off mid-game keeps the save; lid closes in the game", async ({ page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);

    await page.evaluate(() => (window as any).__dualscreen.system.setLid(false));
    await expect.poll(async () => (await cells(page)).lidClosed).toBe(true);
    await page.evaluate(() => (window as any).__dualscreen.system.setLid(true));
    await expect.poll(async () => (await cells(page)).lidClosed).toBe(false);

    await pressA(page, 1);
    await expect.poll(async () => (await cells(page)).saveCounter).toBe(1);
    await page.evaluate(() => (window as any).__dualscreen.system.powerOffNow());
    await expect.poll(() => storedSaveCounter(page)).toBe(1);

    // PictureChat still works afterwards (no game dependency).
    await page.evaluate(() => { const s = (window as any).__dualscreen.system; s.powerOn(); s.launch("picturechat"); });
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.activeAppId)).toBe("picturechat");
  });
});

test.describe("game lifecycle", () => {
  test("switching console model mid-game keeps the game running and saving", async ({ page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    await openConsoleMenu(page);
    await page.getByTestId("console-model-dsi").click();
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.state?.phase)).toBe("running");
    const f0 = (await cells(page)).frame;
    await expect.poll(async () => (await cells(page)).frame).not.toBe(f0);
    await pressA(page, 1);
    await expect.poll(() => storedSaveCounter(page), { timeout: 10_000 }).toBe(1);
    await openConsoleMenu(page);
    await page.getByTestId("console-model-lite").click();
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.state?.phase)).toBe("running");
  });

  test("a hidden tab pauses the game; showing it resumes", async ({ page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    const setHidden = (hidden: boolean) => page.evaluate((h) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await setHidden(true);
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app.state.paused)).toBe(true);
    await page.waitForTimeout(250); // frames already posted by the worker still land
    const f0 = (await cells(page)).frame;
    await page.waitForTimeout(500);
    expect((await cells(page)).frame).toBe(f0);
    await setHidden(false);
    await expect.poll(async () => (await cells(page)).frame).not.toBe(f0);
  });

  test("a full disk is reported to the player and the save lands once space is back", async ({ page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    await page.evaluate(() => {
      const lib = (window as any).__dualscreen.getLibrary();
      (window as any).__realWriteSave = lib.writeSave;
      lib.writeSave = async () => { const e = new Error("There is not enough browser storage for this operation."); (e as any).code = "quota"; throw e; };
    });
    await pressA(page, 1);
    await openConsoleMenu(page);
    const games = page.getByTestId("games-chip");
    await expect(games).toContainText("⚠", { timeout: 10_000 });
    await games.click();
    const notice = page.getByTestId("games-save-error");
    await expect(notice).toContainText("out of storage space");
    for (const theme of ["light", "dark", "oled"]) {
      await games.click();
      const themeButton = page.getByRole("button", { name: "Theme", exact: true });
      await themeButton.click();
      await page.getByTestId(`appearance-${theme}`).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(notice).toBeHidden();
      await themeButton.press("Escape");
      await games.click();
      const { foreground, ratio } = await notice.evaluate((message) => {
        const luminance = (color: string) => {
          const [r, g, b] = color.match(/\d+/g)!.map((value) => {
            const channel = Number(value) / 255;
            return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const foreground = getComputedStyle(message).color;
        const text = luminance(foreground);
        const panel = luminance(getComputedStyle(message.closest(".menu-motion")!.querySelector(".menu-plastic")!).backgroundColor);
        return { foreground, ratio: (Math.max(text, panel) + 0.05) / (Math.min(text, panel) + 0.05) };
      });
      expect(ratio, `${theme} save warning contrast`).toBeGreaterThanOrEqual(4.5);
      await expect(games.getByLabel("Save problem")).toHaveCSS("color", foreground);
    }
    // Space is back: the next poll retries without the game writing again.
    await page.evaluate(() => { const lib = (window as any).__dualscreen.getLibrary(); lib.writeSave = (window as any).__realWriteSave; });
    await expect(page.getByTestId("games-save-error")).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => storedSaveCounter(page)).toBe(1);
  });

  test("a card whose game data is gone shows an error on the console, not a crash", async ({ page }) => {
    await boot(page);
    await importAndInsert(page);
    await page.evaluate(() => { (window as any).__dualscreen.getLibrary().readRom = async () => null; });
    await page.evaluate(() => {
      const s = (window as any).__dualscreen.system;
      s.touch({ phase: "down", x: 128, y: 30 });
      s.touch({ phase: "up", x: 128, y: 30 });
    });
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.state?.phase)).toBe("error");
    expect(await page.evaluate(() => (window as any).__dualscreen.app.state.message.detail)).toMatch(/missing/);
    // The bottom screen shows the explanation (not blank).
    const lit = await page.evaluate(() => {
      const d = (window as any).__dualscreen.system.screens.bottom.ctx.getImageData(0, 0, 256, 192).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 100) n++; return n;
    });
    expect(lit).toBeGreaterThan(50);
  });

  test("an emulator crash keeps the last save and asks for a power cycle", async ({ page }) => {
    await boot(page);
    await importAndInsert(page);
    await launchFromMenu(page);
    await pressA(page, 1);
    await expect.poll(async () => (await cells(page)).saveCounter).toBe(1);
    // Simulated: the core's worker reports a fatal error (as a wasm trap would).
    await page.evaluate(() => (window as any).__dualscreen.app.core.fail(new Error("RuntimeError: unreachable")));
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.app?.state?.phase)).toBe("error");
    await expect.poll(() => storedSaveCounter(page)).toBe(1);
    // Power cycle and play again.
    await page.evaluate(() => { const s = (window as any).__dualscreen.system; s.powerOffNow(); s.powerOn(); s.launch("menu"); });
    await launchFromMenu(page);
    await expect.poll(async () => (await cells(page)).saveAtBoot, { timeout: 10_000 }).toBe("valid");
  });
});
