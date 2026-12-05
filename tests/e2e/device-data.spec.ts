import { openConsoleMenu } from "./helpers";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { HOME_SCREEN_HINT_KEY } from "../../client/src/device/keys";

test.use({ serviceWorkers: "block" });

const ROM = fileURLToPath(new URL("../fixtures/roms/dist/dual-screen-input.nds", import.meta.url));
const EXTENSION = ".dualscreen-space-backup";
const PROFILE = "BackedUp";
const GUEST = "private-guest-credential-never-backs-up";

async function boot(page: Page, source = false) {
  await page.addInitScript(({ source, profile, guest }) => {
    if (sessionStorage.getItem("backup-test-seeded")) return;
    sessionStorage.setItem("backup-test-seeded", "1");
    localStorage.setItem("dualscreen:v1", JSON.stringify({
      state: { view: "flat", ...(source && { hardware: {
        model: "lite", shell: "#1a5276", stickers: ["orbit"],
        stickerPlacement: { orbit: { x: 0.2, y: 0.5, rotation: -18, scale: 1.25 } },
      } }), profile: {
        nickname: source ? profile : "Recipient", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true,
      } },
      version: 4,
    }));
    if (source) {
      localStorage.setItem("dualscreen:environment", JSON.stringify({ room: "desk", daylight: "sunset" }));
      localStorage.setItem("dualscreen:hardware-feedback", "off");
      localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: { fps: 60 } }));
      localStorage.setItem("dualscreen:public-guest", guest);
      sessionStorage.setItem("chat-transient", "transient-chat-never-backs-up");
    }
  }, { source, profile: PROFILE, guest: GUEST });
  await page.goto("/");
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
}

async function openData(page: Page) {
  await openConsoleMenu(page);
  // Device data opens from the Games shelf.
  await page.getByTestId("games-chip").click();
  await page.getByRole("button", { name: "Device data" }).click();
  return page.getByRole("dialog", { name: "Device data" });
}

for (const theme of ["light", "dark"] as const) {
  test(`device data focus stays visible with increased text spacing in ${theme} mode`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: theme });
    await page.route("**/assets/index-*.css", async (route) => {
      const sheet = await route.fetch();
      await route.fulfill({ contentType: "text/css", body: await sheet.text() + `
        .device-data, .device-data * {
          line-height: 1.5 !important;
          letter-spacing: .12em !important;
          word-spacing: .16em !important;
        }
        .device-data p { margin-bottom: 2em !important; }
      ` });
    });
    await boot(page);
    const panel = await openData(page);
    const close = panel.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const description = panel.getByText("Save your profile", { exact: false });
    await expect(description).toHaveCSS("line-height", "19.5px");
    await expect(description).toHaveCSS("margin-bottom", "26px");
    await expect(description).toHaveCSS("letter-spacing", "1.56px");
    await expect(description).toHaveCSS("word-spacing", "2.08px");

    const controls = [
      panel.getByLabel("Type DELETE to confirm"),
      panel.getByRole("button", { name: "Choose backup…" }),
      panel.getByRole("button", { name: "Prepare backup" }),
      close,
    ];
    for (const control of controls) {
      await control.focus();
      await expect(control).toBeFocused();
      const reachesControl = () => control.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      await expect.poll(reachesControl, { message: `Center of ${control} should be reachable when focused` }).toBe(true);
      await expect(close).toBeInViewport({ ratio: 1 });
    }
    await page.keyboard.press("Enter");
    await expect(panel).toBeHidden();
    await expect(page.getByRole("button", { name: "Device data" })).toBeFocused();
  });
}

async function seedLocalCollections(page: Page) {
  return page.evaluate(async () => {
    function seed(dbName: string, store: string, write: (store: IDBObjectStore) => void, auto = false) {
      return new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(dbName, 1);
        open.onerror = () => reject(open.error);
        open.onupgradeneeded = () => open.result.createObjectStore(store, auto ? { keyPath: "id", autoIncrement: true } : {});
        open.onsuccess = () => {
          const transaction = open.result.transaction(store, "readwrite");
          transaction.oncomplete = () => { open.result.close(); resolve(); };
          transaction.onabort = () => { open.result.close(); reject(transaction.error); };
          write(transaction.objectStore(store));
        };
      });
    }
    const canvas = document.createElement("canvas");
    canvas.width = 230;
    canvas.height = 18;
    canvas.getContext("2d")!.fillRect(0, 0, 10, 10);
    const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), "image/png"));
    const bytes = await png.arrayBuffer();
    await seed("dualscreen-scrapbook", "drawings", (store) => { store.add({ bytes }); }, true);
    await seed("dualscreen-console-configurations", "configurations", (store) => {
      store.put([{ name: "My spare console", appearance: { model: "lite", shell: "#342954", charms: [], stickers: ["sprout"], strap: null,
        stickerPlacement: { sprout: { x: 0.25, y: 0.5, rotation: 30, scale: 0.75 } } } }], "saved");
    });
    const lib = (window as any).__dualscreen.getLibrary();
    const [card] = await lib.list();
    await lib.update(card.id, { label: "Archive cart", labelColor: "#a1b2c3", lastPlayedAt: 123 });
    await lib.setArtwork(card.id, png);
    await lib.writeSave(card.gameId, new Uint8Array(512).fill(2));
    await lib.writeSave(card.gameId, new Uint8Array(512).fill(3));
    return [...new Uint8Array(bytes)];
  });
}

async function restoredCollections(page: Page) {
  return page.evaluate(async () => {
    async function read(dbName: string, store: string, key?: string) {
      return new Promise<any>((resolve, reject) => {
        const open = indexedDB.open(dbName, 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const objects = open.result.transaction(store).objectStore(store);
          const request = key ? objects.get(key) : objects.getAll();
          request.onerror = () => { open.result.close(); reject(request.error); };
          request.onsuccess = () => { open.result.close(); resolve(request.result); };
        };
      });
    }
    const lib = (window as any).__dualscreen.getLibrary();
    const [card] = await lib.list();
    const head = await read("dualscreen-library", "saveHeads", card.gameId);
    return {
      nickname: JSON.parse(localStorage.getItem("dualscreen:v1")!).state.profile.nickname,
      graphics: JSON.parse(localStorage.getItem("dualscreen:graphics")!),
      environment: JSON.parse(localStorage.getItem("dualscreen:environment")!),
      hardware: JSON.parse(localStorage.getItem("dualscreen:v1")!).state.hardware,
      hardwareFeedback: localStorage.getItem("dualscreen:hardware-feedback"),
      guest: localStorage.getItem("dualscreen:public-guest"),
      card: { label: card.label, labelColor: card.labelColor, lastPlayedAt: card.lastPlayedAt },
      previous: (await read("dualscreen-library", "saves", head.previous)).data[0],
      current: (await lib.readSave(card.gameId)).data[0],
      drawings: (await read("dualscreen-scrapbook", "drawings")).map(({ bytes }: { bytes: ArrayBuffer }) => [...new Uint8Array(bytes)]),
      consoles: (await read("dualscreen-console-configurations", "configurations", "saved")),
      romSize: (await lib.readRom(card.gameId)).byteLength,
      artwork: [...new Uint8Array(await (await lib.readArtwork(card.artworkId)).arrayBuffer())],
    };
  });
}

test("prepares a local backup lazily and restores it without replacing an existing save", async ({ browser, context, page }) => {
  const chunks: string[] = [];
  page.on("request", (request) => { if (/\/assets\/DeviceData-[^/]+\.js$/.test(new URL(request.url()).pathname)) chunks.push(request.url()); });
  await boot(page, true);
  await page.getByTestId("games-file").setInputFiles(ROM);
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  const png = await seedLocalCollections(page);
  await page.evaluate(() => localStorage.setItem("pc:private-safety:ARCHIVE", "private-safety-never-backs-up"));
  expect(chunks).toHaveLength(0);
  const source = await openData(page);
  await expect(source).toBeVisible();
  // Chromium may satisfy the script from its service worker, which still emits a request.
  expect(chunks).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(source).toBeHidden();
  await expect(page.getByRole("button", { name: "Device data" })).toBeFocused();
  await openData(page);

  await context.setOffline(true);
  const prepareStatus = source.getByRole("region", { name: "Back up this device" }).getByRole("status");
  await expect(prepareStatus).toBeEmpty();
  await source.getByRole("button", { name: "Prepare backup" }).press("Enter");
  await expect(prepareStatus).toHaveText("Backup ready to download.");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    source.getByRole("link", { name: "Download backup" }).press("Enter"),
  ]);
  expect(download.suggestedFilename()).toMatch(/^dualscreen-space-\d{4}-\d{2}-\d{2}\.dualscreen-space-backup$/);
  const bytes = await readFile((await download.path())!);
  expect(bytes.includes(GUEST)).toBe(false);
  expect(bytes.includes("private-safety-never-backs-up")).toBe(false);
  expect(bytes.includes("transient-chat-never-backs-up")).toBe(false);
  expect(bytes.includes(await readFile(ROM))).toBe(true);
  await context.setOffline(false);

  const recipient = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 390, height: 640 } });
  try {
    const destination = await recipient.newPage();
    await boot(destination);
    const panel = await openData(destination);
    await expect(panel).toBeVisible();
    const restore = panel.getByRole("button", { name: "Restore backup" });
    const reload = panel.getByRole("button", { name: "Reload DualScreen Space" });
    const previewStatus = panel.getByRole("region", { name: "Restore a backup" }).getByRole("status");
    await expect(previewStatus).toBeEmpty();
    await expect(panel.locator('input[type="file"]')).toHaveAttribute("accept", ".dualscreen-space-backup");
    const select = async (buffer: Buffer, name = `test${EXTENSION}`) => {
      const chooser = destination.waitForEvent("filechooser");
      await panel.getByRole("button", { name: "Choose backup…" }).press("Enter");
      await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer });
    };

    await recipient.setOffline(true);
    const corrupt = Buffer.from(bytes);
    corrupt[corrupt.length - 1] ^= 0xff;
    await select(corrupt);
    await expect(panel.getByRole("alert")).toHaveText("A file in the backup is damaged.");
    await expect(restore).toBeHidden();
    expect(await destination.evaluate(() => (window as any).__dualscreen.getLibrary().list())).toEqual([]);

    await select(bytes);
    await expect(previewStatus).toContainText("Backup checked. 1 games · 1 cards · 1 with saves");
    await select(bytes, download.suggestedFilename());
    await expect(previewStatus).toContainText("Backup checked. 1 games · 1 cards · 1 with saves");
    expect(await destination.evaluate(() => (window as any).__dualscreen.getLibrary().list())).toEqual([]);
    await restore.press("Enter");
    await expect(reload).toBeFocused();
    await recipient.setOffline(false);
    await Promise.all([destination.waitForEvent("load"), destination.keyboard.press("Enter")]);
    await expect(panel).toBeHidden();
    expect(await restoredCollections(destination)).toMatchObject({
      nickname: PROFILE, graphics: { preset: "low", overrides: { fps: 60 } }, guest: null,
      environment: { room: "desk", daylight: "sunset" }, hardwareFeedback: "off",
      hardware: { shell: "#1a5276", stickerPlacement: { orbit: { x: 0.2, y: 0.5, rotation: -18, scale: 1.25 } } },
      card: { label: "Archive cart", labelColor: "#a1b2c3", lastPlayedAt: 123 },
      previous: 2, current: 3, drawings: [png], consoles: [{ name: "My spare console", appearance: {
        shell: "#342954", stickerPlacement: { sprout: { x: 0.25, y: 0.5, rotation: 30, scale: 0.75 } },
      } }],
      romSize: (await readFile(ROM)).length, artwork: png,
    });
    await destination.evaluate(async () => {
      const lib = (window as any).__dualscreen.getLibrary();
      const [card] = await lib.list();
      await lib.writeSave(card.gameId, new Uint8Array(512).fill(7));
    });

    await openConsoleMenu(destination);
    await destination.getByTestId("games-chip").click();
    await openData(destination);
    await select(bytes);
    await restore.click();
    await expect(panel.getByRole("status").filter({ hasText: "Backup restored." }))
      .toContainText("Kept existing saves for 1 game.");
    await Promise.all([destination.waitForEvent("load"), reload.click()]);
    await expect(panel).toBeHidden();
    expect(await restoredCollections(destination)).toMatchObject({
      previous: 3, current: 7, drawings: [png], consoles: [{ name: "My spare console" }],
    });
    await openConsoleMenu(destination);
    await destination.getByTestId("games-chip").click();
    await expect(destination.getByTestId("games-card")).toHaveCount(1);
  } finally {
    await recipient.close();
  }
});

test("device erase requires confirmation and exclusive access, then clears local personal data", async ({ context, page }) => {
  await boot(page, true);
  expect(await page.evaluate(() => !!(window as any).__dualscreenDeviceLease)).toBe(true);
  await page.getByTestId("games-file").setInputFiles(ROM);
  await expect(page.getByTestId("games-card")).toHaveCount(1);
  await seedLocalCollections(page);
  await page.evaluate((hintKey) => {
    sessionStorage.setItem("pc:resume:TEST", "private-room-seat");
    localStorage.setItem("pc:private-safety:TEST", "private-safety-fixture");
    localStorage.setItem("pc:private-safety:TEST:4", "private-blocks-fixture");
    localStorage.setItem(hintKey, "1");
    localStorage.setItem("unrelated", "keep");
  }, HOME_SCREEN_HINT_KEY);

  const other = await context.newPage();
  await other.goto(new URL("/", page.url()).href);
  await openConsoleMenu(other);
  await other.getByTestId("games-chip").click();
  const otherPanel = await openData(other);
  await otherPanel.getByRole("textbox", { name: "Type DELETE to confirm" }).fill("DELETE");

  const panel = await openData(page);
  const confirm = panel.getByRole("textbox", { name: "Type DELETE to confirm" });
  const erase = panel.getByRole("button", { name: "Erase device data" });
  await expect(erase).toBeDisabled();
  await confirm.fill("Delete");
  await expect(erase).toBeDisabled();
  await confirm.fill("DELETE");
  await Promise.all([erase.click(), otherPanel.getByRole("button", { name: "Erase device data" }).click()]);
  for (const activePanel of [panel, otherPanel]) {
    await expect(activePanel.getByRole("alert")).toHaveText("Close the other DualScreen Space tabs and try again.");
  }
  expect(await page.evaluate(() => (window as any).__dualscreen.getLibrary().list())).toHaveLength(1);

  await other.close();
  await erase.click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Device data erased.");
  const cleared = await page.evaluate(async (hintKey) => {
    const personal = ["dualscreen:v1", "dualscreen:controls", "dualscreen:graphics", "dualscreen:environment", "dualscreen:hardware-feedback", "pc:slot"];
    const databases = (await indexedDB.databases()).map(({ name }) => name);
    let hasRomDirectory = false;
    if (navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory().catch(() => null);
      if (root) hasRomDirectory = await root.getDirectoryHandle("dualscreen-roms").then(() => true, () => false);
    }
    return {
      settings: personal.map((key) => localStorage.getItem(key)),
      hasPersonalDatabase: databases.some((name) => /^dualscreen-(library|scrapbook|console-)/.test(name ?? "")),
      hasRomDirectory,
      homeScreenTip: localStorage.getItem(hintKey),
      guest: localStorage.getItem("dualscreen:public-guest"),
      privateSeat: sessionStorage.getItem("pc:resume:TEST"),
      privateSafety: ["pc:private-safety:TEST", "pc:private-safety:TEST:4"].map((key) => localStorage.getItem(key)),
      unrelated: localStorage.getItem("unrelated"),
    };
  }, HOME_SCREEN_HINT_KEY);
  expect(cleared).toEqual({
    settings: [null, null, null, null, null, null], hasPersonalDatabase: false, hasRomDirectory: false,
    homeScreenTip: null, guest: GUEST, privateSeat: null, privateSafety: [null, null], unrelated: "keep",
  });
  await page.getByRole("link", { name: "Open DualScreen Space" }).click();
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await expect(page.getByText("No cards yet.", { exact: false })).toBeVisible();
});

test("device erase reports blocked storage and retries after that connection closes", async ({ context, page }) => {
  await boot(page, true);
  await page.getByTestId("games-file").setInputFiles(ROM);
  await expect(page.getByTestId("games-card")).toHaveCount(1);

  const old = await context.newPage();
  const url = new URL("/older-tab", page.url()).href;
  await old.route(url, (route) => route.fulfill({ contentType: "text/html", body: "<p>Old release fixture</p>" }));
  await old.goto(url);
  await expect(old.getByText("Old release fixture")).toBeVisible();
  await old.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("dualscreen-library");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      (window as any).__holdDatabase = open.result;
      resolve();
    };
  }));

  const panel = await openData(page);
  await panel.getByRole("textbox", { name: "Type DELETE to confirm" }).fill("DELETE");
  await panel.getByRole("button", { name: "Erase device data" }).click();
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toHaveText("Couldn’t erase games and saves, game files.");
  await page.reload();
  await expect(alert).toHaveText("Couldn’t erase games and saves, game files.");

  const opening = await context.newPage();
  await opening.goto(new URL("/", page.url()).href);
  await opening.waitForFunction(() => !!(window as any).__dualscreen);
  const menu = opening.getByTestId("side-menu-toggle");
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("side-menu-toggle")).toHaveCount(0);
  await old.close();
  await page.getByRole("button", { name: "Retry erasure" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Device data erased.");
  await opening.bringToFront();
  // Either tab can complete the queued recovery after the old connection closes.
  const reopen = opening.getByRole("link", { name: "Open DualScreen Space" });
  await expect(menu.or(reopen)).toBeVisible({ timeout: 15_000 });
  if (await reopen.isVisible()) await reopen.click();
  await openConsoleMenu(opening);
  await expect(opening.getByTestId("games-chip")).toBeVisible({ timeout: 15_000 });
  await expect(opening.getByTestId("games-chip")).toHaveText("Games");
  await opening.close();
});
