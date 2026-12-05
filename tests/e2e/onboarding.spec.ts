import { expect, test, type Page } from "./test";
import { INK_AREA, SEND, roomRect } from "../../client/src/apps/picturechat/layout";
import { openConsoleMenu, center, collectMessages, messages, stroke, tap } from "./helpers";

function consoleState(page: Page) {
  return page.evaluate(() => {
    const system = (window as any).__dualscreen?.system;
    return system && { app: system.activeAppId, wantsText: system.wantsText, transitioning: system.transitioning };
  });
}

test("an unconfigured visitor powers on, sets a nickname and sends a drawing without an account", async ({ page }, testInfo) => {
  const websocketPaths: string[] = [];
  page.on("websocket", (socket) => websocketPaths.push(new URL(socket.url()).pathname));
  const start = performance.now();
  await page.goto("/");
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Flat view" }).click();
  const power = page.getByTestId("power-on");
  await expect(power).toBeVisible();
  const powerControlMs = performance.now() - start;
  await power.click();

  await expect.poll(() => consoleState(page)).toMatchObject({ app: "boot" });
  await expect.poll(async () => {
    // The warning accepts a real touch after the start-up chime and fade.
    const state = await consoleState(page);
    if (state?.app === "boot") await tap(page, 128, 96);
    return consoleState(page);
  }, { timeout: 15_000, intervals: [250, 500] }).toMatchObject({ app: "setup", transitioning: false });

  const acceptSetupStep = () => tap(page, 215, 177);
  await acceptSetupStep(); // favourite colour
  await acceptSetupStep(); // birthday
  await expect.poll(() => consoleState(page)).toMatchObject({ app: "setup", wantsText: true });
  await page.keyboard.type("Guest");
  await acceptSetupStep(); // nickname
  await acceptSetupStep(); // optional personal message
  await expect.poll(() => consoleState(page), { timeout: 15_000 }).toMatchObject({ app: "menu", transitioning: false });
  expect(websocketPaths).toEqual([]);

  await tap(page, 72, 88); // PictureChat tile in the DS Lite menu
  await expect.poll(() => consoleState(page)).toMatchObject({ app: "picturechat", transitioning: false });
  const room = center(roomRect(0));
  await tap(page, room.x, room.y);
  await expect(page.getByTestId("people-chip")).toHaveText("Room A · 1/16");
  const joinedRoomMs = performance.now() - start;
  await collectMessages(page);
  await stroke(page, [[INK_AREA.x + 24, INK_AREA.y + 24], [INK_AREA.x + 55, INK_AREA.y + 45]]);
  const send = center(SEND);
  await tap(page, send.x, send.y);
  await expect.poll(() => messages(page)).toMatchObject([{ from: { nickname: "Guest" } }]);
  expect(websocketPaths).toEqual(["/ws"]);

  await testInfo.attach("first-session-timing", {
    contentType: "application/json",
    body: JSON.stringify({ powerControlMs, joinedRoomMs, drawingEchoMs: performance.now() - start }),
  });
});

test("the native setup completes first boot with labelled fields and keyboard submission", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    if (!localStorage.getItem("dualscreen:v1")) {
      localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat" } }));
    }
  });
  await page.goto("/");
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Power on", exact: true }).press("Enter");
  await openConsoleMenu(page);
  const trigger = page.getByRole("button", { name: "Console setup", exact: true });
  const panel = page.getByRole("dialog", { name: "Console setup", exact: true });
  const heading = panel.getByRole("heading", { name: "Console setup", exact: true });
  await trigger.press("Enter");
  await expect(heading).toBeFocused();
  await expect(panel.getByRole("heading", { name: "Welcome to DualScreen Space" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await panel.getByRole("button", { name: "Continue", exact: true }).press("Enter");

  const nickname = panel.getByRole("textbox", { name: "Nickname (required)" });
  const color = panel.getByRole("combobox", { name: "Favorite color" });
  const birthday = panel.getByRole("group", { name: "Birthday" });
  const month = birthday.getByRole("combobox", { name: "Month" });
  const day = birthday.getByRole("combobox", { name: "Day" });
  const message = panel.getByRole("textbox", { name: "Personal message (optional)" });
  const finish = panel.getByRole("button", { name: "Finish setup" });
  await expect(nickname).toBeEmpty();
  await expect.poll(() => consoleState(page)).toMatchObject({ app: "setup", transitioning: false });
  await expect(heading).toBeFocused();
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  for (const control of [panel.getByRole("button", { name: "Close", exact: true }), nickname, color, month, day, message, finish]) {
    await page.keyboard.press(tab);
    await expect(control).toBeFocused();
    await expect(control).toBeInViewport();
  }
  await page.keyboard.press("Enter");
  await expect(nickname).toBeFocused();
  await expect(nickname).toHaveAttribute("aria-invalid", "true");
  await expect(panel.getByRole("alert")).toHaveText("Enter a nickname with 1 to 10 visible characters.");

  await nickname.pressSequentially("  Key User");
  await color.selectOption({ label: "Navy" });
  await day.selectOption("31");
  await month.selectOption({ label: "February" });
  await expect(day).toHaveValue("29");
  await expect(day.getByRole("option", { name: "30" })).toHaveCount(0);
  await message.pressSequentially("Hello!");
  await message.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Console model" }).locator('button[aria-pressed="true"]')).toBeFocused();
  await expect.poll(() => consoleState(page), { timeout: 15_000 }).toMatchObject({ app: "menu", transitioning: false });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("dualscreen:v1")!).state.profile)).toMatchObject({
    nickname: "Key User", color: 12, birthMonth: 2, birthDay: 29, message: "Hello!", configured: true,
  });
});
