import { expect, test, type Page } from "./test";
import { openConsoleMenu, RawClient, privateProtocolFrame, useShortTextSpacing, revealSessionCode } from "./helpers";

const newSession = () => "INV" + Math.random().toString(36).slice(2, 8).toUpperCase();

async function useFlatConsole(page: Page) {
  // A first-time profile with only the rendering preference preselected.
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view: "flat" }, version: 4 }));
  });
}

function connection(page: Page) {
  return page.evaluate(() => {
    const debug = (window as any).__dualscreen;
    const net = debug.currentNet();
    return net && { session: net.session, room: net.room, status: net.status, wantsText: debug.system.wantsText };
  });
}

test("short invitations show the readonly link and code as keyboard focus advances", async ({ page, browserName }) => {
  await useShortTextSpacing(page);
  await useFlatConsole(page);
  await page.goto(`/?s=${newSession()}`);
  await openConsoleMenu(page);
  const opener = page.getByRole("button", { name: "Invite a friend" });
  await opener.press("Enter");
  const panel = page.getByRole("dialog", { name: "Private room invitations" });
  await expect(panel.getByRole("button", { name: "Close" })).toBeFocused();
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(panel.getByRole("combobox", { name: "Room to share" })).toBeFocused();
  for (const label of ["Room code", "Invitation link"]) {
    await page.keyboard.press(tab);
    const field = panel.getByRole("textbox", { name: label, exact: true });
    await expect(field).toBeFocused();
    await expect(field).toHaveCSS("letter-spacing", "1.92px");
    await expect(field).toBeInViewport({ ratio: 1 });
    expect(await field.evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe(await field.inputValue());
  }
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});

test("keeps the room-code example and input boundary readable across themes", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await useFlatConsole(page);
  await page.goto("/");
  const panel = page.getByRole("dialog", { name: "Private room invitations" });
  const field = panel.getByRole("textbox", { name: "Enter a room code", exact: true });
  const samples = [];

  for (const theme of ["light", "dark", "oled"]) {
    await openConsoleMenu(page);
    const themeButton = page.getByRole("button", { name: "Theme", exact: true });
    if (await themeButton.getAttribute("aria-expanded") === "false") await themeButton.click();
    if (theme === "oled") await page.getByRole("button", { name: "OLED", exact: true }).click();
    else await page.getByRole("radio", { name: theme === "light" ? "Light" : "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await openConsoleMenu(page);
    await page.getByRole("button", { name: "Invite a friend" }).click();
    await expect(field).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(field).toHaveAttribute("placeholder", "ABC234:B");

    const sample = await field.evaluate((input) => {
      const style = getComputedStyle(input, "::placeholder");
      const field = getComputedStyle(input);
      const surface = field.backgroundColor;
      const dialogSurface = getComputedStyle(input.closest("dialog")!).backgroundColor;
      // Composite the placeholder over the real field background, including
      // its computed alpha and opacity, before comparing luminance.
      const swatch = document.createElement("canvas");
      swatch.width = swatch.height = 1;
      const context = swatch.getContext("2d")!;
      const luminance = () => Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
        .map((channel) => channel / 255)
        .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
        .reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
      context.fillStyle = surface;
      context.fillRect(0, 0, 1, 1);
      const background = luminance();
      context.globalAlpha = Number(style.opacity);
      context.fillStyle = style.color;
      context.fillRect(0, 0, 1, 1);
      const foreground = luminance();
      const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      context.globalAlpha = 1;
      context.fillStyle = dialogSurface;
      context.fillRect(0, 0, 1, 1);
      const adjacent = luminance();
      context.fillStyle = field.backgroundClip === "border-box" ? surface : dialogSurface;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = field.borderTopColor;
      context.fillRect(0, 0, 1, 1);
      return { color: style.color, opacity: style.opacity, surface, placeholderRatio: contrast(background, foreground),
        borderColor: field.borderTopColor, borderWidth: parseFloat(field.borderTopWidth),
        borderRatio: contrast(luminance(), adjacent) };
    });
    expect(sample.placeholderRatio, `${theme} room-code example contrast`).toBeGreaterThanOrEqual(4.5);
    expect(sample.borderWidth).toBeGreaterThan(0);
    expect(sample.borderRatio, `${theme} room-code input boundary contrast`).toBeGreaterThanOrEqual(3);
    expect(sample.opacity).toBe("1");
    samples.push({ theme, ...sample });
    await panel.getByRole("button", { name: "Close", exact: true }).click();
  }
  await testInfo.attach("room-code-field-contrast", {
    body: JSON.stringify(samples), contentType: "application/json",
  });
});

test("shares a private room by link, QR, and code, and a fresh guest joins it directly", async ({ browser, page, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const guest = await context.newPage();
  const session = newSession();
  const requested: URL[] = [];
  page.on("request", (request) => requested.push(new URL(request.url())));
  try {
    await useFlatConsole(page);
    await page.goto(`/?s=${session}`);
    await openConsoleMenu(page);
    const trigger = page.getByRole("button", { name: "Invite a friend" });
    await expect(trigger).toBeVisible();
    expect(await connection(page)).toBeNull();
    expect(requested.some((url) => /\/Invite(?:Panel|Qr)-/.test(url.pathname))).toBe(false);

    await trigger.click();
    const panel = page.getByRole("dialog", { name: "Private room invitations" });
    await panel.getByLabel("Room to share").selectOption({ label: "Room C" });
    await expect(panel.getByRole("textbox", { name: "Room code", exact: true })).toHaveValue(`${session}:C`);
    const link = await panel.getByLabel("Invitation link").inputValue();
    expect(link).toBe(new URL(`/?s=${session}&r=C`, baseURL).href);
    expect(requested.some((url) => /\/InviteQr-/.test(url.pathname))).toBe(false);
    await panel.getByRole("button", { name: "Show QR code" }).click();
    await expect(panel.getByRole("img", { name: "QR code for this invitation link" })).toBeVisible();
    expect(requested.some((url) => /\/InviteQr-/.test(url.pathname))).toBe(true);
    expect(requested.every((url) => url.origin === new URL(baseURL!).origin)).toBe(true);
    expect(await connection(page)).toBeNull();

    const entry = panel.getByLabel("Enter a room code");
    await entry.fill(`${session}:C`);
    await entry.press("Enter");
    await expect(page.getByTestId("people-chip")).toHaveText("Room C · 1/16");

    await useFlatConsole(guest);
    await guest.goto(link);
    const invitation = guest.getByRole("dialog", { name: "PictureChat invitation" });
    await expect(invitation.getByRole("button", { name: "Join Room C" })).toBeVisible();
    expect(await connection(guest)).toBeNull();
    await invitation.getByRole("button", { name: "Join Room C" }).click();
    await expect.poll(() => connection(guest)).toMatchObject({ session, room: 2, status: "online", wantsText: true });
    await expect(invitation).toHaveCount(0);
    await expect(guest.getByTestId("people-chip")).toHaveText("Room C · 2/16");
    await expect(guest).toHaveURL(new URL(`/?s=${session}`, baseURL).href);
  } finally {
    await context.close();
  }
});

test("the solo invite action surfaces the active room and returns to the ordinary launcher when a friend joins", async ({ browser, page, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const guest = await context.newPage();
  const session = (newSession() + "23456789").slice(0, 16);
  try {
    await page.setViewportSize({ width: 320, height: 256 });
    await useFlatConsole(page);
    await page.addInitScript(() => {
      const clipboard = { value: "", blocked: false };
      (window as any).inviteClipboard = clipboard;
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: async (link: string) => {
          if (clipboard.blocked) throw new DOMException("Clipboard blocked by the fixture", "NotAllowedError");
          clipboard.value = link;
        },
      } });
    });
    await page.goto(`/?s=${session}&r=C`);
    const invitation = page.getByRole("dialog", { name: "PictureChat invitation" });
    await invitation.getByRole("button", { name: "Join Room C" }).press("Enter");
    await expect(page.getByTestId("people-chip")).toHaveText("Room C · 1/16");
    await openConsoleMenu(page);
    const solo = page.getByRole("button", { name: "Invite to Room C", exact: true });
    await solo.scrollIntoViewIfNeeded();
    await expect(solo).toBeInViewport({ ratio: 1 });
    expect(await solo.evaluate((button) => {
      const box = button.getBoundingClientRect();
      return button === document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    })).toBe(true);
    await solo.press("Enter");
    const panel = page.getByRole("dialog", { name: "Private room invitations" });
    await expect(panel.getByRole("combobox", { name: "Room to share" })).toHaveValue("2");
    const url = new URL(`/?s=${session}&r=C`, baseURL).href;
    const copy = panel.getByRole("button", { name: "Copy link", exact: true });
    await copy.press("Enter");
    await expect(panel.getByRole("status")).toHaveText("Link copied.");
    expect(await page.evaluate(() => (window as any).inviteClipboard.value)).toBe(url);
    await expect.poll(() => connection(page)).toMatchObject({ session, room: 2 });
    await expect(page).toHaveURL(new URL(`/?s=${session}`, baseURL).href);

    await page.evaluate(() => { (window as any).inviteClipboard.blocked = true; });
    await copy.press("Enter");
    await expect(panel.getByRole("status")).toHaveText("Copy the selected link.");
    const link = panel.getByRole("textbox", { name: "Invitation link", exact: true });
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport({ ratio: 1 });
    expect(await link.evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe(url);
    await page.keyboard.press("Escape");
    await expect(solo).toBeFocused();

    await useFlatConsole(guest);
    await guest.goto(url);
    await expect.poll(() => connection(guest)).toBeNull();
    await guest.getByRole("dialog", { name: "PictureChat invitation" }).getByRole("button", { name: "Join Room C" }).press("Enter");
    await expect(page.getByTestId("people-chip")).toHaveText("Room C · 2/16");
    await expect(solo).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Invite a friend", exact: true })).toBeFocused();
  } finally {
    await context.close();
  }
});

test("opens a legacy session without auto-joining, then accepts a room code from the keyboard", async ({ page }) => {
  const legacy = newSession();
  const target = newSession();
  await useFlatConsole(page);
  await page.goto(`/?s=${legacy}`);
  await expect(await revealSessionCode(page)).toHaveText(legacy);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await connection(page)).toBeNull();

  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Invite a friend" }).click();
  const field = page.getByLabel("Enter a room code");
  await field.fill(`${target}:I`);
  await field.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Enter a room code like ABC234:B, or a private session code.");
  expect(await connection(page)).toBeNull();
  await field.fill(` ${target.toLowerCase()}:d `);
  await field.press("Enter");
  await expect.poll(() => connection(page)).toMatchObject({ session: target, room: 3, wantsText: true });
  await expect(await revealSessionCode(page)).toHaveText(target);
});

test("dismissing an invitation does not open chat", async ({ page }) => {
  const session = newSession();
  await useFlatConsole(page);
  await page.goto(`/?s=${session}&r=B`);
  const panel = page.getByRole("dialog", { name: "PictureChat invitation" });
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel).toHaveCount(0);
  expect(await connection(page)).toBeNull();
  await expect(page).toHaveURL(new RegExp(`[?]s=${session}$`));
  await page.reload();
  await expect(await revealSessionCode(page)).toHaveText(session);
  await expect(panel).toHaveCount(0);
});

test("a URL missing a valid session never prompts to join a generated room", async ({ page }) => {
  await useFlatConsole(page);
  await page.goto("/?s=!&r=B");
  await expect(await revealSessionCode(page)).toHaveText(/^[A-HJ-NP-Z2-9]{16}$/);
  await expect(page).toHaveURL(/\?s=[A-HJ-NP-Z2-9]{16}$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await connection(page)).toBeNull();
});

test("cancels a room join queued behind the handshake", async ({ page }) => {
  let releaseWelcome: (() => void) | undefined;
  const joinedRooms: number[] = [];
  await page.routeWebSocket((url) => url.pathname === "/ws", (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      const frame = privateProtocolFrame(data);
      if (frame?.t === "join") joinedRooms.push(frame.room);
      server.send(data);
    });
    server.onMessage((data) => {
      if (privateProtocolFrame(data)?.t === "welcome") releaseWelcome = () => socket.send(data);
      else socket.send(data);
    });
  });
  const session = newSession();
  await useFlatConsole(page);
  await page.goto(`/?s=${session}&r=D`);
  const panel = page.getByRole("dialog", { name: "PictureChat invitation" });
  await panel.getByRole("button", { name: "Join Room D" }).click();
  await expect(panel.getByRole("status")).toHaveText("Joining Room D…");
  await expect.poll(() => Boolean(releaseWelcome)).toBe(true);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel).toHaveCount(0);
  releaseWelcome!();
  await expect.poll(() => connection(page)).toMatchObject({ session, room: null, status: "online", wantsText: false });
  expect(joinedRooms).toEqual([]);
});

test("keeps the intended room when the relay reconnects", async ({ page }) => {
  let available = false;
  await page.routeWebSocket((url) => url.pathname === "/ws", (socket) => {
    if (available) socket.connectToServer();
    else socket.close({ code: 1013, reason: "Simulated connection failure" });
  });
  const session = newSession();
  await useFlatConsole(page);
  await page.goto(`/?s=${session}&r=B`);
  const panel = page.getByRole("dialog", { name: "PictureChat invitation" });
  await panel.getByRole("button", { name: "Join Room B" }).click();
  await expect(panel.getByRole("status")).toHaveText("Offline. Waiting to join Room B…");
  available = true;
  await expect.poll(() => connection(page)).toMatchObject({ session, room: 1, status: "online", wantsText: true });
  await expect(panel).toHaveCount(0);
});

test("shows a full-room message and can retry when a seat opens", async ({ page, baseURL }) => {
  const session = newSession();
  const members = await Promise.all(Array.from({ length: 16 }, (_, i) => RawClient.connect(baseURL!, session, `Guest${i}`)));
  try {
    for (const member of members) expect((await member.join(1)).t).toBe("joined");
    await useFlatConsole(page);
    await page.goto(`/?s=${session}&r=B`);
    const panel = page.getByRole("dialog", { name: "PictureChat invitation" });
    const join = panel.getByRole("button", { name: "Join Room B" });
    await join.click();
    await expect(panel.getByRole("alert")).toHaveText("Room B is full.");
    expect(await connection(page)).toMatchObject({ session, room: null });
    members[0].send({ t: "leave" });
    await members[1].next((message) => message.t === "member_leave" && message.member.id === members[0].me.id);
    await join.click();
    await expect.poll(() => connection(page)).toMatchObject({ session, room: 1 });
    await expect(panel).toHaveCount(0);
  } finally {
    members.forEach((member) => member.close());
  }
});

test("copies the private session code without revealing it", async ({ page }) => {
  const session = newSession();
  await useFlatConsole(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (text: string) => {
        if (document.body.dataset.clipboardBlocked) throw new DOMException("Clipboard blocked", "NotAllowedError");
        document.body.dataset.clipboard = text;
      },
    } });
  });
  await page.goto(`/?s=${session}`);
  await openConsoleMenu(page);
  const controls = page.locator(".session");
  const code = controls.getByTestId("session-code");
  const visibility = controls.getByRole("button", { name: "Show private session code" });
  await expect(visibility).toHaveAttribute("aria-pressed", "false");
  await expect(code).toHaveCount(0);
  await controls.getByRole("button", { name: "Copy session code", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-clipboard", session);
  await expect(controls.getByRole("status")).toHaveText("Code copied.");
  await expect(code).toHaveCount(0);
  await page.evaluate(() => { document.body.dataset.clipboardBlocked = "true"; });
  await controls.getByRole("button", { name: "Copy session code", exact: true }).click();
  await expect(controls.getByRole("status")).toHaveText("Couldn’t copy the code.");
  await expect(code).toHaveCount(0);
  await visibility.click();
  await expect(visibility).toHaveAttribute("aria-pressed", "true");
  await expect(code).toHaveText(session);
  await visibility.click();
  await expect(code).toHaveCount(0);
  await page.reload();
  await openConsoleMenu(page);
  await expect(visibility).toHaveAttribute("aria-pressed", "false");
  await expect(code).toHaveCount(0);
});
