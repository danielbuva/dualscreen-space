import { expect, type Page } from "./test";
import { test } from "./peers";
import { ROOM_EXIT } from "../../client/src/apps/picturechat/layout";
import {
  RawClient,
  bootIntoPictureChat,
  center,
  collectMessages,
  events,
  messages,
  netState,
  oneLinePayload,
  privateProtocolFrame,
  recordEvents,
  tap,
} from "./helpers";

const ROOM_A = { x: 128, y: 48 };
const newSession = () => "NET" + Math.random().toString(36).slice(2, 8).toUpperCase();

/** Send a one-line message from a page through its ChatNet. */
const sendFrom = (page: Page) =>
  page.evaluate((data) => (window as any).__dualscreen.getNet().send(228, 16, data), oneLinePayload());

let raws: RawClient[] = [];
test.afterEach(() => {
  for (const r of raws) r.close();
  raws = [];
});

for (const exit of [false, true]) {
  test(exit ? "leaving PictureChat cancels a room tap made while connecting" : "one tap joins a room once PictureChat connects", async ({ page }) => {
    let releaseWelcome: (() => void) | undefined;
    await page.routeWebSocket((url) => url.pathname === "/ws", (socket) => {
      const server = socket.connectToServer();
      server.onMessage((data) => {
        if (privateProtocolFrame(data)?.t === "welcome") releaseWelcome = () => socket.send(data);
        else socket.send(data);
      });
    });
    await page.addInitScript(() => {
      localStorage.setItem("dualscreen:v1", JSON.stringify({
        state: { view: "flat", profile: { nickname: "Tester", color: 4, message: "", configured: true } },
        version: 4,
      }));
    });
    await page.goto(`/?s=${newSession()}`);
    await page.evaluate(() => (window as any).__dualscreen.system.powerOn("picturechat"));
    await expect.poll(() => Boolean(releaseWelcome)).toBe(true);
    await expect.poll(() => netState(page, "net.status")).toBe("connecting");

    await tap(page, ROOM_A.x, ROOM_A.y);
    if (exit) {
      const { x, y } = center(ROOM_EXIT);
      await tap(page, x, y);
      await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.activeAppId)).toBe("menu");
    }
    releaseWelcome!();
    await expect.poll(() => netState(page, "net.status")).toBe("online");
    await expect.poll(() => netState(page, "net.wantRoom")).toBe(exit ? null : 0);
    await expect.poll(() => netState(page, "net.room")).toBe(exit ? null : 0);
    if (!exit) {
      await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.wantsText)).toBe(true);
    }
  });
}

test("the 17th member cannot join a full room", async ({ page, baseURL }) => {
  const session = newSession();
  // 16 occupants as lightweight protocol clients from Node.
  raws = await Promise.all(Array.from({ length: 16 }, (_, i) => RawClient.connect(baseURL!, session, "Bot" + i, i % 16)));
  for (const r of raws) expect((await r.join(0)).t).toBe("joined");

  await bootIntoPictureChat(page, session, "Late", 4);
  await recordEvents(page);
  await expect.poll(() => netState(page, "net.counts[0]")).toBe(16);

  // Through the real UI: tapping room A does not get us in.
  await tap(page, ROOM_A.x, ROOM_A.y);
  await page.waitForTimeout(300);
  expect(await netState(page, "net.room")).toBeNull();

  // Bypassing the client-side check, the server still refuses.
  await page.evaluate(() => (window as any).__dualscreen.getNet().join(0));
  await expect.poll(async () => (await events(page)).some((e) => e.t === "full" && e.room === 0)).toBe(true);
  expect(await netState(page, "net.room")).toBeNull();
  for (const r of raws) expect(r.inbox.some((m) => m.t === "member_join" && m.member.nickname === "Late")).toBe(false);

  // A seat frees up -> counts update live and the browser can join.
  raws[0].send({ t: "leave" });
  await expect.poll(() => netState(page, "net.counts[0]")).toBe(15);
  await tap(page, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => netState(page, "net.room")).toBe(0);
  await expect.poll(() => netState(page, "net.members.length")).toBe(16);
  await raws[1].next((m) => m.t === "member_join" && m.member.nickname === "Late");
});

test("dropping offline and back keeps the seat and delivers missed messages", async ({ page: alice, baseURL, browserName }) => {
  const session = newSession();
  const emulateRelay = browserName !== "chromium";
  let relayAvailable = true;
  let dropRelay: (() => Promise<void[]>) | undefined;
  if (emulateRelay) {
    // Desktop WebKit and Firefox offline emulation leave established WebSockets connected.
    const close = { code: 1012, reason: "Simulated relay outage" };
    await alice.routeWebSocket((url) => url.pathname === "/ws", (socket) => {
      if (!relayAvailable) return socket.close(close);
      const server = socket.connectToServer();
      dropRelay = () => Promise.all([server.close(close), socket.close(close)]);
    });
  }
  await bootIntoPictureChat(alice, session, "Alice", 2);
  await recordEvents(alice);
  await collectMessages(alice);
  await alice.evaluate(() => (window as any).__dualscreen.getNet().join(0));
  await expect.poll(() => netState(alice, "net.room")).toBe(0);
  const aliceId = await netState<string>(alice, "net.me.id");

  const bob = await RawClient.connect(baseURL!, session, "Bob", 11);
  raws.push(bob);
  await bob.join(0);
  await expect.poll(() => netState(alice, "net.members.length")).toBe(2);

  bob.send({ t: "send", id: "bobmsg000001", w: 228, h: 16, data: oneLinePayload() });
  await expect.poll(async () => (await messages(alice)).length).toBe(1);

  if (emulateRelay) {
    relayAvailable = false;
    expect(dropRelay).toBeDefined();
    await dropRelay!();
  } else {
    await alice.context().setOffline(true);
  }
  // Chromium still exercises the browser offline event and ping probe.
  await expect.poll(() => netState(alice, "net.status"), { timeout: 15_000 }).not.toBe("online");

  // Messages sent while Alice is away...
  bob.send({ t: "send", id: "bobmsg000002", w: 228, h: 16, data: oneLinePayload() });
  bob.send({ t: "send", id: "bobmsg000003", w: 228, h: 16, data: oneLinePayload() });
  await bob.next((m) => m.t === "ack" && m.id === "bobmsg000003");
  // ...and one she composes while offline (queued, retried after resume).
  const pendingId = await sendFrom(alice);
  expect(await netState(alice, "net.pendingCount")).toBe(1);
  expect(bob.inbox.some((m) => m.t === "message" && m.msg.id === pendingId)).toBe(false);

  if (emulateRelay) relayAvailable = true;
  else await alice.context().setOffline(false);
  await expect.poll(() => netState(alice, "net.status"), { timeout: 15_000 }).toBe("online");

  // Same seat: same member id, still in room A, nobody saw her leave.
  expect(await netState(alice, "net.me.id")).toBe(aliceId);
  await expect.poll(() => netState(alice, "net.room")).toBe(0);
  expect(bob.inbox.some((m) => m.t === "member_leave")).toBe(false);

  // Missed messages were replayed, in order, exactly once; her queued one went out once.
  await expect.poll(async () => (await messages(alice)).map((m) => m.id)).toEqual([
    "bobmsg000001",
    "bobmsg000002",
    "bobmsg000003",
    pendingId,
  ]);
  const fromAlice = await bob.next((m) => m.t === "message" && m.msg.id === pendingId);
  expect(fromAlice.msg.from.id).toBe(aliceId);
  await expect.poll(() => netState(alice, "net.pendingCount")).toBe(0);
  await alice.waitForTimeout(500);
  expect(bob.inbox.filter((m) => m.t === "message" && m.msg.id === pendingId)).toHaveLength(1);
  const seqs = (await messages(alice)).map((m) => m.seq);
  expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
});

test("switching rooms updates counts and members for everyone", async ({ page: a, newPeer, baseURL }) => {
  const session = newSession();
  const b = await newPeer();
  await bootIntoPictureChat(a, session, "Ann", 5);
  await bootIntoPictureChat(b, session, "Ben", 9);
  const watcher = await RawClient.connect(baseURL!, session, "Watch", 1);
  raws.push(watcher);
  await watcher.join(0);

  await tap(a, ROOM_A.x, ROOM_A.y);
  await expect.poll(() => netState(a, "net.room")).toBe(0);
  await expect.poll(() => netState(b, "net.counts.join()")).toBe("2,0,0,0,0,0,0,0");
  await watcher.next((m) => m.t === "member_join" && m.member.nickname === "Ann");

  await a.evaluate(() => (window as any).__dualscreen.getNet().join(2));
  await expect.poll(() => netState(a, "net.room")).toBe(2);
  await expect.poll(() => netState(b, "net.counts.join()")).toBe("1,0,1,0,0,0,0,0");
  await watcher.next((m) => m.t === "member_leave" && m.member.nickname === "Ann");
  expect(await netState(a, "net.members.map(m => m.nickname).join()")).toBe("Ann");

  // Messages in room C don't reach room A.
  await collectMessages(a);
  await sendFrom(a);
  await expect.poll(async () => (await messages(a)).length).toBe(1);
  await a.waitForTimeout(300);
  expect(watcher.inbox.some((m) => m.t === "message")).toBe(false);

  await a.evaluate(() => (window as any).__dualscreen.getNet().leave());
  await expect.poll(() => netState(a, "net.room")).toBeNull();
  await expect.poll(() => netState(b, "net.counts.join()")).toBe("1,0,0,0,0,0,0,0");
});

test("invalid payloads from a browser are rejected without affecting others", async ({ page: alice, newPeer }) => {
  const session = newSession();
  const bob = await newPeer();
  await bootIntoPictureChat(alice, session, "Alice", 2);
  await bootIntoPictureChat(bob, session, "Bob", 11);
  for (const p of [alice, bob]) {
    await p.evaluate(() => (window as any).__dualscreen.getNet().join(0));
    await collectMessages(p);
  }
  await expect.poll(() => netState(alice, "net.members.length")).toBe(2);

  // An attacker page opens its own raw socket in the same session and misbehaves.
  const attacker = await newPeer();
  await attacker.goto("/health");
  const result = await attacker.evaluate(async (session) => {
    const url = new URL("/ws", location.origin.replace(/^http/, "ws"));
    url.searchParams.set("room", session);
    const ws = new WebSocket(url);
    const got: any[] = [];
    let closeCode = 0;
    ws.onmessage = (e) => got.push(JSON.parse(e.data));
    const closed = new Promise<void>((r) => (ws.onclose = (e) => ((closeCode = e.code), r())));
    await new Promise((r) => (ws.onopen = r));
    ws.send(JSON.stringify({ t: "hello", v: 1, session, nickname: "‮evil​", color: 0 }));
    await new Promise((r) => setTimeout(r, 200));
    const frames = [
      "not json",
      "null",
      '{"t":"__proto__"}',
      '{"t":"join","room":99}',
      JSON.stringify({ t: "send", id: "evil00000001", w: 228, h: 16, data: "!!!!" }),
      JSON.stringify({ t: "send", id: "evil00000002", w: 999, h: 16, data: "" }),
      JSON.stringify({ t: "send", id: "evil00000003", w: 228, h: 16, data: btoa(String.fromCharCode(255, 99)) }),
      JSON.stringify({ t: "profile", nickname: "​​", color: 0 }),
      JSON.stringify({ t: "hello", v: 1, session, nickname: "x", color: 0, __proto__: { admin: true } }),
      new Uint8Array([1, 2, 3]),
      "x".repeat(70 * 1024), // over the frame limit: server closes the socket
    ];
    for (const f of frames) ws.send(f as any);
    await Promise.race([closed, new Promise((r) => setTimeout(r, 5000))]);
    return { got, closeCode };
  }, session);

  const welcome = result.got.find((m) => m.t === "welcome");
  expect(welcome.you.nickname).toBe("evil"); // bidi override and zero-width stripped
  expect(result.got.filter((m) => m.t === "error").length).toBeGreaterThanOrEqual(5);
  expect(result.got.some((m) => m.t === "message" || m.t === "joined")).toBe(false);
  expect(result.closeCode, JSON.stringify(result.got.slice(-3))).toBeGreaterThanOrEqual(1008);

  // Legit users are unaffected and still chatting.
  await sendFrom(alice);
  await expect.poll(async () => {
    const [echo, delivered] = await Promise.all([messages(alice), messages(bob)]);
    return [echo.length, delivered.length];
  }).toEqual([1, 1]);
  expect(await netState(bob, "net.status")).toBe("online");
  const health = await (await attacker.request.get("/health")).json();
  expect(health.ok).toBe(true);
});

test("an offline room switch clears the visible log and never delivers the old room's drawing", async ({ page: alice, baseURL }) => {
  const session = newSession();
  await bootIntoPictureChat(alice, session, "Alice");
  await collectMessages(alice);
  await alice.evaluate(() => (window as any).__dualscreen.getNet().join(0));
  await expect.poll(() => netState(alice, "net.room")).toBe(0);
  const watcher = await RawClient.connect(baseURL!, session, "Watch");
  raws.push(watcher);
  await watcher.join(1);
  await sendFrom(alice);
  await expect.poll(async () => (await messages(alice)).length).toBe(1);

  // A local network drop leaves the server seat resumable.
  await alice.evaluate(() => (window as any).__dualscreen.getNet().lost());
  const drawing = await sendFrom(alice);
  await alice.evaluate(() => (window as any).__dualscreen.getNet().join(1));
  await expect.poll(() => netState(alice, "net.room")).toBe(1);

  const fresh = await sendFrom(alice);
  await watcher.next((m) => m.t === "message" && m.msg.id === fresh);
  expect(watcher.inbox.filter((m) => m.t === "message").map((m) => m.msg.id)).toEqual([fresh]);
  const visibleLog = () => alice.evaluate(() =>
    (window as any).__dualscreen.system.app.log.map((e: any) => e.kind === "msg" ? "drawing" : e.room),
  );
  await expect.poll(visibleLog).toEqual([1, "drawing"]);
  expect((await messages(alice)).some((m) => m.id === drawing)).toBe(false);
});

test("powering off releases the room and reopening PictureChat creates a fresh connection", async ({ page, baseURL }) => {
  const session = newSession();
  await bootIntoPictureChat(page, session, "Alice");
  const watcher = await RawClient.connect(baseURL!, session, "Watch");
  raws.push(watcher);
  await watcher.join(0);
  await page.evaluate(() => (window as any).__dualscreen.getNet().join(0));
  await expect.poll(() => netState(page, "net.room")).toBe(0);
  const oldId = await netState(page, "net.me.id");
  await page.evaluate(() => {
    const { system, getNet } = (window as any).__dualscreen;
    (window as any).__oldNet = getNet();
    system.launch("menu");
    system.powerOffNow();
  });
  expect(await page.evaluate(() => (window as any).__oldNet.status)).toBe("offline");
  await watcher.next((m) => m.t === "member_leave" && m.member.id === oldId, 3000);

  await page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    system.powerOn();
    system.launch("picturechat");
  });
  await expect.poll(() => netState(page, "net.status")).toBe("online");
  expect(await netState(page, "net.me.id")).not.toBe(oldId);
  expect(await netState(page, "net.room")).toBeNull();
});
