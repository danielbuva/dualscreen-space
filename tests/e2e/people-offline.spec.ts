import { expect, test } from "./test";
import { openConsoleMenu, RawClient, bootIntoPictureChat, netState, privateProtocolFrame, tap } from "./helpers";

// Test the current document's warmed module independently of the PWA cache.
test.use({ serviceWorkers: "block" });

test("a confirmed private join warms People for its first opening offline", async ({ page, baseURL }) => {
  const session = "PEOPLE" + Date.now().toString(36).toUpperCase();
  const peopleChunk = (address: string) => /\/assets\/PeoplePanel-[^/]+\.js$/.test(new URL(address).pathname);
  const requests: string[] = [];
  page.on("request", (request) => { if (peopleChunk(request.url())) requests.push(request.url()); });

  let receiveJoined: (() => void) | undefined;
  let disconnect: (() => Promise<void[]>) | undefined;
  let relayOnline = true;
  await page.routeWebSocket((url) => url.pathname === "/ws", (socket) => {
    const close = { code: 1012, reason: "Simulated relay outage" };
    if (!relayOnline) return socket.close(close);
    const server = socket.connectToServer();
    disconnect = () => Promise.all([server.close(close), socket.close(close)]);
    server.onMessage((data) => {
      if (privateProtocolFrame(data)?.t === "joined" && !receiveJoined) {
        receiveJoined = () => socket.send(data);
      } else {
        socket.send(data);
      }
    });
  });

  const bob = await RawClient.connect(baseURL!, session, "Bob", 4);
  try {
    expect((await bob.join(0)).t).toBe("joined");
    await bootIntoPictureChat(page, session, "Alice", 2);
    await openConsoleMenu(page);
    const chip = page.getByTestId("people-chip");
    const panel = page.getByRole("dialog", { name: "People in this room" });
    await expect(chip).toBeHidden();
    expect(requests).toEqual([]);

    await tap(page, 128, 48);
    await expect.poll(() => !!receiveJoined).toBe(true);
    expect(await netState(page, "net.room")).toBeNull();
    expect(requests).toEqual([]);

    const warming = page.waitForResponse((response) => peopleChunk(response.url()));
    receiveJoined!();
    const response = await warming;
    expect(response.ok()).toBe(true);
    expect(await response.finished()).toBeNull();
    await expect(chip).toHaveText("Room A · 2/16");
    await expect(chip).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();

    relayOnline = false;
    await page.context().setOffline(true);
    // WebKit can keep an established socket alive under browser offline emulation.
    await disconnect!();
    await expect.poll(() => netState(page, "net.status")).not.toBe("online");

    await openConsoleMenu(page);
    await chip.click();
    await expect(panel.getByText("Bob", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Mute", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Unmute", exact: true })).toBeVisible();
    expect(requests).toHaveLength(1);
  } finally {
    bob.close();
  }
});
