import { expect } from "./test";
import { test } from "./peers";
import { INK_AREA, MEMBER_CHIPS, PROFILE_CLOSE, SEND, TOOLS, roomRect } from "../../client/src/apps/picturechat/layout";
import { openConsoleMenu, bootIntoPictureChat, center, collectMessages, messages, netState, stroke, tap, useShortTextSpacing } from "./helpers";

const ROOM_A = center(roomRect(0));
const SEND_POINT = center(SEND);
const CLOSE_PROFILE = center(PROFILE_CLOSE);

test("short chat keeps the keyboard-focused Send button visible after a drawing error", async ({ page, browserName }) => {
  await useShortTextSpacing(page);
  const session = "DRAW" + Math.random().toString(36).slice(2, 10).toUpperCase();
  await bootIntoPictureChat(page, session, "Artist");
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Invite a friend" }).press("Enter");
  await page.getByRole("button", { name: "Join Room A on this console" }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Private room invitations" })).toHaveCount(0);
  await expect.poll(() => netState(page, "net.room")).toBe(0);

  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Chat controls" });
  await trigger.press("Enter");
  const panel = page.getByRole("dialog", { name: "Chat controls" });
  await expect(panel.getByRole("heading", { name: "Chat controls" })).toBeFocused();
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const sendAs = panel.getByRole("combobox", { name: "Send as" });
  for (const control of [panel.getByRole("button", { name: "Close" }), panel.getByRole("log"), sendAs]) {
    await page.keyboard.press(tab);
    await expect(control).toBeFocused();
  }
  await sendAs.selectOption("drawing");
  await page.keyboard.press(tab);
  await expect(panel.getByRole("textbox", { name: "Drawing description (optional)" })).toBeFocused();
  await page.keyboard.press(tab);
  const send = panel.getByRole("button", { name: "Send drawing" });
  await expect(send).toBeFocused();
  // The short-text-spacing override (0.12em) still applies at the button's own font size.
  expect(await send.evaluate((button) => {
    const style = getComputedStyle(button);
    return Math.abs(parseFloat(style.letterSpacing) - 0.12 * parseFloat(style.fontSize));
  })).toBeLessThan(0.01);
  await send.evaluate((button) => {
    // Recreate a dialog scrolled just far enough to expose the focused action.
    const dialog = button.closest("dialog")!;
    dialog.scrollTop += button.getBoundingClientRect().bottom - dialog.getBoundingClientRect().bottom + 4;
  });
  await expect(send).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");
  const error = panel.getByRole("alert");
  await expect(error).toHaveText("Add ink to the drawing pad before sending.");
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(send).toBeFocused();
  await expect(send).toBeInViewport({ ratio: 1 });
});

test("private chat has keyboard room controls and a readable live message log", async ({ page: alice, newPeer, browserName }) => {
  const bob = await newPeer();
  // macOS WebKit uses Option+Tab to include native buttons.
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const session = "READ" + Math.random().toString(36).slice(2, 10).toUpperCase();
  await alice.setViewportSize({ width: 320, height: 568 });
  await alice.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({
      version: 4, state: { view: "flat", profile: { nickname: "Alice", color: 3, configured: true } },
    }));
  });
  await alice.goto(`/?s=${session}`);
  await openConsoleMenu(alice);
  await alice.getByRole("button", { name: "Invite a friend" }).press("Enter");
  await alice.getByRole("button", { name: "Join Room A on this console" }).press("Enter");
  await expect(alice.getByRole("dialog", { name: "Private room invitations" })).toHaveCount(0);
  await bootIntoPictureChat(bob, session, "Bob");

  await openConsoleMenu(alice);
  const trigger = alice.getByRole("button", { name: "Chat controls" });
  await trigger.press("Enter");
  const panel = alice.getByRole("dialog", { name: "Chat controls" });
  await expect(panel.getByRole("heading", { name: "Chat controls" })).toBeFocused();
  await alice.keyboard.press(tab);
  await expect(panel.getByRole("button", { name: "Close" })).toBeFocused();
  await panel.getByRole("button", { name: "Leave room" }).press("Enter");
  await alice.keyboard.press(tab);
  await expect(panel.getByRole("button", { name: /Join Room A/ })).toBeFocused();
  await alice.keyboard.press(`Shift+${tab}`);
  await expect(panel.getByRole("button", { name: "Close" })).toBeFocused();
  await alice.keyboard.press(tab);
  await alice.keyboard.press("Enter");
  const status = panel.getByRole("status");
  await expect(status).toHaveText("Joined Room A.");
  await expect(status).toBeFocused();
  await tap(bob, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => netState(bob, "net.room")).toBe(0);
  await collectMessages(bob);

  const log = panel.getByRole("log", { name: "Messages" });
  const message = panel.getByRole("textbox", { name: "Message", exact: true });
  await panel.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(panel.getByRole("alert")).toHaveText("Enter a message to send.");
  await message.fill("Hello from the web controls!");
  await alice.keyboard.press(tab);
  await expect(panel.getByRole("button", { name: "Send message" })).toBeFocused();
  await alice.keyboard.press("Enter");
  await expect(log).toContainText("Alice Hello from the web controls!");
  await expect.poll(async () => (await messages(bob))[0]?.data.length ?? 0).toBeGreaterThan(0);

  await bob.keyboard.type("Hello from the console!");
  await tap(bob, SEND_POINT.x, SEND_POINT.y);
  await expect(log).toContainText("Bob Hello from the console!");
  await expect(panel.getByRole("button", { name: "Send message" })).toBeFocused();

  await stroke(bob, [[INK_AREA.x + 100, INK_AREA.y + 6], [INK_AREA.x + 118, INK_AREA.y + 12]]);
  await openConsoleMenu(bob);
  const bobControls = bob.getByRole("button", { name: "Chat controls" });
  await bobControls.press("Enter");
  const bobPanel = bob.getByRole("dialog", { name: "Chat controls" });
  await bobPanel.getByRole("combobox", { name: "Send as" }).selectOption("drawing");
  await bobPanel.getByRole("textbox", { name: "Drawing description (optional)" }).fill("One rising line");
  await bobPanel.getByRole("button", { name: "Send drawing" }).press("Enter");
  await expect(log).toContainText("Bob One rising line");
  await bob.keyboard.press("Escape");
  await stroke(bob, [[INK_AREA.x + 100, INK_AREA.y + 6], [INK_AREA.x + 118, INK_AREA.y + 12]]);
  await tap(bob, SEND_POINT.x, SEND_POINT.y);
  await expect(log).toContainText("Bob Drawing without a description");

  await panel.getByRole("button", { name: "Leave room" }).press("Enter");
  await expect(status).toHaveText("Left the room.");
  await expect(status).toBeFocused();
  await expect(log).toHaveCount(0);
  await alice.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("an open chat honors live reduced-motion changes on arrival and history navigation", async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await bootIntoPictureChat(page, "MOTION" + Math.random().toString(36).slice(2, 8), "Artist");
  await tap(page, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => netState(page, "net.room")).toBe(0);
  await collectMessages(page);
  const history = () => page.evaluate(() => {
    const { logPosition, presentedLogPosition, scroll } = (window as any).__dualscreen.system.app;
    return { offset: logPosition.target - presentedLogPosition, scroll };
  });
  const scrollHistory = async (direction: "up" | "down") => {
    const point = center(TOOLS.find(({ id }) => id === direction)!.r);
    await tap(page, point.x, point.y);
  };

  await expect.poll(history).toEqual({ offset: 0, scroll: 0 });
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
  await stroke(page, [[INK_AREA.x + 120, INK_AREA.y + 3], [INK_AREA.x + 150, INK_AREA.y + 76]]);
  await tap(page, SEND_POINT.x, SEND_POINT.y);
  await expect.poll(async () => (await messages(page)).length).toBe(1);
  // The arrival glide starts on the next frame, then moves every frame after it.
  await page.clock.runFor(34);
  const incoming = (await history()).offset;
  expect(incoming).toBeGreaterThan(0);
  expect(incoming).toBeLessThan(84);

  await page.emulateMedia({ reducedMotion: "reduce" });
  // WebKit can deliver the media change just after a frame; the glide would still need ~8 frames.
  await page.clock.runFor(34);
  expect(await history()).toEqual({ offset: 0, scroll: 0 });
  await page.keyboard.type("Second drawing");
  await tap(page, SEND_POINT.x, SEND_POINT.y);
  await expect.poll(async () => (await messages(page)).length).toBe(2);
  // The relay echo can land just after a frame; a glide would still need ~8 frames.
  await page.clock.runFor(34);
  expect(await history()).toEqual({ offset: 0, scroll: 0 });
  await scrollHistory("up");
  expect(await history()).toEqual({ offset: 0, scroll: 1 });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await scrollHistory("down");
  const resumed = await history();
  expect(resumed.scroll).toBe(0);
  expect(resumed.offset).toBeGreaterThan(0);
  expect(await netState(page, "net.room")).toBe(0);
});

test("tapping a member displays their personal message on the top screen", async ({ page, newPeer }) => {
  const session = "PROFILE" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const guest = await newPeer();
  await bootIntoPictureChat(page, session, "A");
  await tap(page, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => netState(page, "net.room")).toBe(0);
  await bootIntoPictureChat(guest, session, "B", 2, "Hello from B!");
  await tap(guest, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => netState(page, "net.members[1]?.message")).toBe("Hello from B!");

  const messagePixel = () => page.evaluate(() => {
    const { top } = (window as any).__dualscreen.system.screens;
    return Array.from(top.ctx.getImageData(30, 89, 1, 1).data);
  });
  const before = await messagePixel();
  await tap(page, MEMBER_CHIPS.x + 20, center(MEMBER_CHIPS).y); // second chip for the one-letter names A and B
  await expect.poll(messagePixel).toEqual([40, 48, 56, 255]); // first ink pixel of "H"
  await tap(page, CLOSE_PROFILE.x, CLOSE_PROFILE.y);
  await expect.poll(messagePixel).toEqual(before);
});

test("two independent browsers exchange a drawing in the same room", async ({ page: alice, newPeer }) => {
  const session = "E2E" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const bob = await newPeer();
  // The pixel comparison checks the settled LCD in both browser contexts.
  await Promise.all([alice, bob].map((page) => page.emulateMedia({ reducedMotion: "reduce" })));
  await bootIntoPictureChat(alice, session, "Alice", 2);
  await bootIntoPictureChat(bob, session, "Bob", 11);

  await tap(alice, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => alice.evaluate(() => (window as any).__dualscreen.getNet().room)).toBe(0);
  await expect.poll(() => bob.evaluate(() => (window as any).__dualscreen.getNet().counts[0])).toBe(1);

  await tap(bob, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => alice.evaluate(() => (window as any).__dualscreen.getNet().members.length)).toBe(2);

  await collectMessages(alice);
  await collectMessages(bob);

  // Alice draws a zig-zag in the composition box and presses SEND.
  await stroke(alice, [
    [INK_AREA.x + 55, INK_AREA.y + 17],
    [INK_AREA.x + 95, INK_AREA.y + 57],
    [INK_AREA.x + 135, INK_AREA.y + 17],
    [INK_AREA.x + 175, INK_AREA.y + 57],
  ]);
  await tap(alice, SEND_POINT.x, SEND_POINT.y);

  await expect.poll(async () => (await messages(bob)).length).toBe(1);
  // The sender's own copy is the server echo; it can land a few ms after Bob's.
  await expect.poll(async () => (await messages(alice)).length).toBe(1);
  const [got] = await messages(bob);
  const [echo] = await messages(alice);
  expect(got.from.nickname).toBe("Alice");
  expect(got.data).toBe(echo.data); // byte-identical payload on both clients
  expect(got.h).toBeGreaterThanOrEqual(16);

  // Both clients render the received message identically on the top screen.
  const topHash = (p: typeof alice) =>
    p.evaluate(() => {
      const c: HTMLCanvasElement = (window as any).__dualscreen.system.screens.top.canvas;
      const d = c.getContext("2d")!.getImageData(0, 0, 256, 192).data;
      let h = 0;
      for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) | 0;
      return h;
    });
  // Bob's log has an extra "Bob entered" notice vs Alice's, so compare just the message row.
  const msgPixels = (p: typeof alice) =>
    p.evaluate(() => {
      const c: HTMLCanvasElement = (window as any).__dualscreen.system.screens.top.canvas;
      return Array.from(c.getContext("2d")!.getImageData(15, 150, 228, 40).data).join(",");
    });
  // Rendering happens on the next animation frame after delivery; wait for both to settle.
  await expect.poll(async () => (await msgPixels(alice)) === (await msgPixels(bob)), { timeout: 5000 }).toBe(true);
  void topHash;
});

test("simultaneous sends arrive in the same order for everyone", async ({ page, newPeer }) => {
  const session = "E2E" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const pages = [page, await newPeer(), await newPeer()];
  await Promise.all(pages.map((p, i) => bootIntoPictureChat(p, session, "P" + i, i)));
  for (const p of pages) {
    await p.evaluate(() => (window as any).__dualscreen.getNet().join(1));
    await collectMessages(p);
  }
  await expect.poll(() => pages[0].evaluate(() => (window as any).__dualscreen.getNet().members.length)).toBe(3);
  await Promise.all(
    pages.map((p) =>
      p.evaluate(() => {
        const net = (window as any).__dualscreen.getNet();
        // A one-line 228×16 message with a single ink pixel run.
        // RLE: (255,0)… build via the app path would be slower; payload validity is what matters here.
        const px = new Uint8Array(228 * 16);
        px[5] = 1;
        const runs: number[] = [];
        let i = 0;
        while (i < px.length) {
          let r = 1;
          while (i + r < px.length && px[i + r] === px[i] && r < 255) r++;
          runs.push(r, px[i]);
          i += r;
        }
        net.send(228, 16, btoa(String.fromCharCode(...runs)));
      }),
    ),
  );
  let orders: string[][] = [];
  await expect.poll(async () => {
    orders = await Promise.all(pages.map(async (p) => (await messages(p)).map((m) => m.seq + ":" + m.from.nickname)));
    return orders.map((order) => order.length);
  }).toEqual([3, 3, 3]);
  expect(orders[0]).toEqual(orders[1]);
  expect(orders[1]).toEqual(orders[2]);
});
