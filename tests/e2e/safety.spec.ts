import { expect, type Page } from "./test";
import { randomBytes } from "node:crypto";
import { test } from "./peers";
import { openConsoleMenu, bootIntoPictureChat, collectMessages, messages, oneLinePayload } from "./helpers";

test("muting a member from the people panel hides their new messages on that device only", async ({ page: alice, newPeer }) => {
  const session = "SAFE" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const bob = await newPeer();
  const carol = await newPeer();
  for (const [p, n, c] of [[alice, "Alice", 2], [bob, "Bob", 11], [carol, "Carol", 7]] as const) {
    await bootIntoPictureChat(p, session, n, c);
    await p.evaluate(() => (window as any).__dualscreen.getNet().join(0));
    await collectMessages(p);
  }
  await expect.poll(() => bob.evaluate(() => (window as any).__dualscreen.getNet().members.length)).toBe(3);

  // Bob opens the panel (outside the console) and mutes Alice.
  await openConsoleMenu(bob);
  await bob.getByTestId("people-chip").click();
  const row = bob.getByRole("dialog", { name: "People in this room" }).locator("li", { hasText: "Alice" });
  await row.getByRole("button", { name: "Mute" }).click();
  await expect(row.getByRole("button", { name: "Unmute" })).toBeVisible();

  const payload = oneLinePayload();
  await alice.evaluate((d) => (window as any).__dualscreen.getNet().send(228, 16, d), payload);
  await expect.poll(async () => (await messages(carol)).length).toBe(1);
  await expect.poll(async () => (await messages(alice)).length).toBe(1);
  // Give Bob ample time to (not) receive it.
  await bob.waitForTimeout(500);
  expect(await messages(bob)).toHaveLength(0);

  // Unmuting restores delivery of new messages.
  await row.getByRole("button", { name: "Unmute" }).click();
  await alice.evaluate((d) => (window as any).__dualscreen.getNet().send(228, 16, d), payload);
  await expect.poll(async () => (await messages(bob)).length).toBe(1);
});

test("people panel is absent until PictureChat opens a room, and opens no connection by itself", async ({ page }) => {
  await page.goto("/?s=NOCONN1");
  await page.waitForFunction(() => (window as any).__dualscreen);
  await page.waitForTimeout(500);
  await expect(page.getByTestId("people-chip")).toHaveCount(0);
  // No chat connection exists until PictureChat asks for one.
  expect(await page.evaluate(() => (window as any).__dualscreen.currentNet())).toBeNull();
});

test("private mutes and blocks follow the invitation across new seats and rooms", async ({ page: alice, newPeer }) => {
  const code = () => "SAFE" + randomBytes(4).toString("hex").toUpperCase();
  const invitation = code();
  const bob = await newPeer();
  const witness = await newPeer();
  const peers = [[alice, "Alice"], [bob, "Bob"], [witness, "Witness"]] as const;
  const join = async (page: Page, session: string, name: string, room: number) => {
    await bootIntoPictureChat(page, session, name);
    await page.evaluate((room) => (window as any).__dualscreen.getNet().join(room), room);
    await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.currentNet()?.room)).toBe(room);
    await collectMessages(page);
  };
  const who = (page: Page) => page.evaluate(() => {
    const { id, peer } = (window as any).__dualscreen.currentNet().me;
    return { id, peer };
  });
  const row = (page: Page, nickname: string) => page.getByRole("dialog", { name: "People in this room" })
    .getByRole("listitem").filter({ hasText: nickname });
  const send = (page: Page) => page.evaluate((data) => (window as any).__dualscreen.getNet().send(228, 16, data), oneLinePayload());
  const authors = async (page: Page) => (await messages(page)).map(({ from }) => from.nickname);
  const proveBlocked = async () => {
    await send(alice);
    await send(bob);
    await expect.poll(() => authors(witness)).toEqual(expect.arrayContaining(["Alice", "Bob"]));
    await send(witness);
    await expect.poll(() => authors(alice)).toContain("Witness");
    await expect.poll(() => authors(bob)).toContain("Witness");
    expect(await authors(alice)).not.toContain("Bob");
    expect(await authors(bob)).not.toContain("Alice");
  };
  await Promise.all(peers.map(([page, name]) => join(page, invitation, name, 0)));
  const before = await Promise.all([who(alice), who(bob)]);
  await openConsoleMenu(bob);
  await bob.getByTestId("people-chip").click();
  await row(bob, "Alice").getByRole("button", { name: "Mute", exact: true }).click();
  await row(bob, "Alice").getByRole("button", { name: "Block", exact: true }).click();
  await expect(row(bob, "Alice").getByRole("button", { name: "Unblock" })).toBeVisible();
  await proveBlocked();

  // Leave the resumable seats behind, then join D as fresh seats.
  await Promise.all(peers.map(([page]) => page.evaluate(() => (window as any).__dualscreen.currentNet().shutdown())));
  await Promise.all(peers.map(([page, name]) => join(page, invitation, name, 3)));
  const after = await Promise.all([who(alice), who(bob)]);
  for (let i = 0; i < after.length; i++) {
    expect(after[i].id).not.toBe(before[i].id);
    expect(after[i].peer).toBe(before[i].peer);
  }
  await openConsoleMenu(bob);
  await bob.getByTestId("people-chip").click();
  await expect(row(bob, "Alice").getByRole("button", { name: "Unmute" })).toBeVisible();
  await expect(row(bob, "Alice").getByRole("button", { name: "Unblock" })).toBeVisible();
  await proveBlocked();

  // A different invite uses distinct identities and preferences in the same browsers.
  const separate = code();
  await Promise.all(peers.slice(0, 2).map(([page, name]) => join(page, separate, name, 0)));
  const isolated = await Promise.all([who(alice), who(bob)]);
  for (let i = 0; i < isolated.length; i++) expect(isolated[i].peer).not.toBe(after[i].peer);
  await send(alice);
  await send(bob);
  await expect.poll(() => authors(alice)).toContain("Bob");
  await expect.poll(() => authors(bob)).toContain("Alice");

  await Promise.all(peers.slice(0, 2).map(([page, name]) => join(page, invitation, name, 1)));
  await openConsoleMenu(bob);
  await bob.getByTestId("people-chip").click();
  await row(bob, "Alice").getByRole("button", { name: "Unmute" }).click();
  await row(bob, "Alice").getByRole("button", { name: "Unblock" }).click();
  await expect(row(bob, "Alice").getByRole("button", { name: "Block", exact: true })).toBeVisible();
  await send(alice);
  await send(bob);
  await expect.poll(() => authors(alice)).toContain("Bob");
  await expect.poll(() => authors(bob)).toContain("Alice");
});
