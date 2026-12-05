import { readFile } from "node:fs/promises";
import { expect, test } from "./test";
import { INK_AREA, SEND, TOOLS, roomRect } from "../../client/src/apps/picturechat/layout";
import { closeConsoleMenu, openConsoleMenu, bootIntoPictureChat, center, collectMessages, messages, privateProtocolFrame, stroke, tap } from "./helpers";

const ROOM_A = center(roomRect(0));
const SEND_POINT = center(SEND);
const SCROLL_UP = center(TOOLS.find(({ id }) => id === "up")!.r);

const firstDrawing: [number, number][] = [
  [INK_AREA.x + 60, INK_AREA.y + 17],
  [INK_AREA.x + 100, INK_AREA.y + 27],
  [INK_AREA.x + 160, INK_AREA.y + 17],
];

test("the local scrapbook saves drafts and selected messages, and exports the same PNG offline", async ({ context, page }) => {
  const outboundDrawings: string[] = [];
  const requests: string[] = [];
  const downloadedNames: string[] = [];
  page.on("download", (download) => downloadedNames.push(download.suggestedFilename()));
  await page.addInitScript(() => {
    if (!localStorage.getItem("dualscreen:v1")) {
      localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat" } }));
    }
    const share = { supported: true, outcome: "shared", files: [] as object[] };
    (window as any).drawingShare = share;
    Object.defineProperty(navigator, "canShare", { value: ({ files }: ShareData) =>
      share.supported && files?.length === 1 && files[0].type === "image/png" });
    Object.defineProperty(navigator, "share", { value: async ({ files, title }: ShareData) => {
      const file = files![0];
      share.files.push({ title, count: files!.length, name: file.name, mime: file.type,
        bytes: Array.from(new Uint8Array(await file.arrayBuffer())) });
      if (share.outcome === "cancel") throw new DOMException("Canceled by the fixture", "AbortError");
      if (share.outcome === "unavailable") throw new DOMException("Blocked by the fixture", "NotAllowedError");
    } });
  });
  page.on("request", (request) => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => {
    if (typeof payload === "string" && privateProtocolFrame(payload)?.t === "send") outboundDrawings.push(payload);
  }));
  const session = `SCRAP${Date.now().toString(36).toUpperCase()}`;
  await page.goto(`/?s=${session}`);
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active))).toBe(true);
  // An already-open document stays uncontrolled until its next navigation.
  await bootIntoPictureChat(page, session, "Artist", 7);
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await tap(page, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.getNet().room)).toBe(0);
  await collectMessages(page);
  await stroke(page, firstDrawing);
  expect(requests.some((url) => url.includes("ScrapbookPanel-"))).toBe(false);
  await page.evaluate(() => { (window as any).drawingShare.supported = false; });

  await openConsoleMenu(page);
  const scrapbook = page.getByRole("button", { name: "Scrapbook", exact: true });
  const panel = page.getByRole("dialog", { name: "Scrapbook" });
  await scrapbook.click();
  await expect(panel.getByText("No saved drawings yet.")).toBeVisible();
  await panel.getByRole("button", { name: "Save draft" }).click();
  await expect(panel.getByRole("status")).toHaveText("Drawing saved on this device.");
  await expect(panel.getByRole("button", { name: /Share PNG/ })).toHaveCount(0);
  await expect(panel.getByRole("link", { name: "Download PNG for drawing 1" })).toBeVisible();
  expect(outboundDrawings).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(scrapbook).toBeFocused();
  await closeConsoleMenu(page);

  await tap(page, SEND_POINT.x, SEND_POINT.y);
  await expect.poll(async () => (await messages(page)).length).toBe(1);
  await stroke(page, firstDrawing.map(([x, y]) => [x + 18, y + 2]));
  await tap(page, SEND_POINT.x, SEND_POINT.y);
  await expect.poll(async () => (await messages(page)).length).toBe(2);
  await tap(page, SCROLL_UP.x, SCROLL_UP.y);
  await openConsoleMenu(page);
  await scrapbook.click();
  await panel.getByRole("button", { name: "Save selected message" }).click();
  await expect(panel.getByRole("img")).toHaveCount(2);
  expect(outboundDrawings).toHaveLength(2);

  // Compare the pixel interior of the older, selected log card on the LCD with the stored PNG.
  const matchesLcd = () => panel.getByRole("img", { name: "Saved drawing 2", exact: true }).evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    const top = (window as any).__dualscreen.system.screens.top.ctx as CanvasRenderingContext2D;
    const lcd = top.getImageData(25, 191 - height, width - 2, height - 2).data;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const png = ctx.getImageData(1, 1, width - 2, height - 2).data;
    return png.every((value, index) => value === lcd[index]);
  });
  await expect.poll(matchesLcd).toBe(true);

  await expect.poll(() => page.evaluate(async () => {
    const cachesForOrigin = await caches.keys();
    const paths = (await Promise.all(cachesForOrigin.map(async (name) =>
      (await caches.open(name)).keys()))).flat().map(({ url }) => new URL(url).pathname);
    return paths.some((path) => /\/ScrapbookPanel-/.test(path)) && paths.some((path) => /\/fileShare-/.test(path));
  })).toBe(true);

  await context.setOffline(true);
  // Reload rather than reusing a mounted panel or an in-memory module.
  const reopened = await page.reload();
  expect(reopened?.fromServiceWorker()).toBe(true);
  await openConsoleMenu(page);
  await scrapbook.click();
  await expect(panel.getByRole("img")).toHaveCount(2);
  const pngSrc = await panel.getByRole("img", { name: "Saved drawing 2", exact: true }).getAttribute("src");
  expect(pngSrc).toMatch(/^blob:/);
  const storedPng = await page.evaluate(async () => {
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const open = indexedDB.open("dualscreen-scrapbook", 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const read = open.result.transaction("drawings").objectStore("drawings").get(2);
        read.onerror = () => reject(read.error);
        read.onsuccess = () => { open.result.close(); resolve(read.result.bytes); };
      };
    });
    return Array.from(new Uint8Array(bytes));
  });

  const requestCount = requests.length;
  const share = panel.getByRole("button", { name: "Share PNG for drawing 2" });
  const savePng = panel.getByRole("link", { name: "Download PNG for drawing 2" });
  const shares = () => page.evaluate(() => (window as any).drawingShare.files);
  expect(await shares()).toEqual([]);

  await page.evaluate(() => { (window as any).drawingShare.outcome = "cancel"; });
  await share.press("Enter");
  await expect.poll(shares).toHaveLength(1);
  await expect(share).toBeEnabled();
  await expect(share).toBeFocused();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(savePng).toBeVisible();

  await page.evaluate(() => { (window as any).drawingShare.outcome = "unavailable"; });
  await share.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("Download the PNG");
  await expect(savePng).toBeVisible();

  await page.evaluate(() => { (window as any).drawingShare.outcome = "shared"; });
  await share.press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Drawing shared.");
  const expectedFile = { title: "PictureChat drawing", count: 1, name: "picturechat-drawing-2.png", mime: "image/png", bytes: storedPng };
  expect(await shares()).toEqual([expectedFile, expectedFile, expectedFile]);
  expect(downloadedNames).toEqual([]);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    savePng.click(),
  ]);
  expect(download.suggestedFilename()).toBe(expectedFile.name);
  const downloadedPng = await readFile((await download.path())!);
  expect(downloadedPng.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(downloadedPng).toEqual(Buffer.from(storedPng));

  page.once("dialog", (confirmation) => confirmation.accept());
  await panel.getByRole("button", { name: "Delete drawing 2" }).click();
  await expect(panel.getByRole("img")).toHaveCount(1);
  await panel.getByRole("button", { name: "Close" }).click();
  await scrapbook.click();
  await expect(panel.getByRole("img")).toHaveCount(1);
  expect(requests.slice(requestCount)).toEqual([]);
});
