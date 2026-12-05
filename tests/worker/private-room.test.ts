import { env, exports } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterEach, expect, test } from "vitest";
import worker, { allowOrigin } from "../../worker/src/index";
import {
  COMPOSE_LINE_H, COMPOSE_W, PROTOCOL_VERSION, RESUME_GRACE_MS, createBitmap, encodeBitmap,
  type ClientMsg, type ServerMsg,
} from "@dualscreen/shared";

const ORIGIN = "https://dualscreen.test";
const peers: WebSocket[] = [];

function ink() {
  const bitmap = createBitmap(COMPOSE_W, COMPOSE_LINE_H);
  bitmap.px[0] = 1;
  return { w: bitmap.w, h: bitmap.h, data: encodeBitmap(bitmap) };
}

function request(path: string, options?: RequestInit) {
  return exports.default.fetch(new Request(new URL(path, ORIGIN), options));
}

type Frame<T extends ServerMsg["t"]> = Extract<ServerMsg, { t: T }>;

async function connect(session: string, nickname: string, resume?: string) {
  const response = await request(`/ws?room=${session}`, { headers: { Origin: ORIGIN, Upgrade: "websocket" } });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  expect(socket).toBeDefined();
  peers.push(socket);
  const frames: ServerMsg[] = [];
  socket.addEventListener("message", (event) => { frames.push(JSON.parse(String(event.data))); });
  socket.accept();

  async function next<T extends ServerMsg["t"]>(type: T, predicate?: (frame: Frame<T>) => boolean): Promise<Frame<T>> {
    const find = () => (frames.filter((frame) => frame.t === type) as Frame<T>[]).find((frame) => !predicate || predicate(frame));
    await expect.poll(find, { timeout: 4_000, message: `Expected ${type} for ${nickname}` }).toBeDefined();
    return find()!;
  }

  const send = (frame: ClientMsg) => socket.send(JSON.stringify(frame));
  send({ t: "hello", v: PROTOCOL_VERSION, session, nickname, color: 4, resume });
  const welcome = await next("welcome");
  expect(welcome.you.nickname).toBe(nickname);
  return { socket, frames, next, send, welcome };
}

afterEach(() => {
  for (const socket of peers.splice(0)) {
    if (socket.readyState === WebSocket.OPEN) socket.close(1000, "Test complete");
  }
});

test("the release health and disabled public and hosted feedback routes work in the Workers runtime", async () => {
  const health = await request("/health");
  expect(health.status).toBe(200);
  expect(health.headers.get("Cache-Control")).toContain("no-store");
  expect(await health.json()).toMatchObject({ ok: true, relay: "durable-object" });

  const discovery = await request("/api/public-rooms");
  expect(discovery.status).toBe(404);
  expect(await discovery.json()).toEqual({ rooms: [] });
  const publicSocket = await request("/ws/public", { headers: { Origin: ORIGIN, Upgrade: "websocket" } });
  expect(publicSocket.status).toBe(404);
  const erasure = await request("/api/public-rooms/delete", { method: "POST", headers: { Origin: ORIGIN, "Content-Length": "0" } });
  expect(erasure.status).toBe(503);
  for (const [path, body] of [["/api/feedback/prepare", { available: false, reason: "disabled" }], ["/api/feedback", { status: "unavailable" }]] as const) {
    const feedback = await request(path, { method: "POST", headers: { Origin: ORIGIN } });
    expect(feedback.status).toBe(503);
    expect(await feedback.json()).toEqual(body);
  }
});

test("private invitation admission rejects a foreign origin and a missing room", async () => {
  const foreign = await request("/ws?room=RELAYSAME", { headers: { Origin: "https://other.test", Upgrade: "websocket" } });
  expect(foreign.status).toBe(403);
  const noInvitation = await request("/ws", { headers: { Origin: ORIGIN, Upgrade: "websocket" } });
  expect(noInvitation.status).toBe(400);
});

test("the private preview returns an unconfirmed erasure without a public room binding", async () => {
  const previewEnv = { ...env, PUBLIC_ROOMS: undefined } as Parameters<typeof worker.fetch>[1];
  const response = await worker.fetch(new Request(new URL("/api/public-rooms/delete", ORIGIN), {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Length": "0" },
  }), previewEnv);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ outcome: "unconfirmed" });
});

test("the production relay requires the apex while preview remains same-origin", () => {
  const production = { RELAY_CANONICAL_ORIGIN: "https://dualscreen.space" };
  const preview = "https://dualscreen-space-preview.example.workers.dev";
  const check = (host: string, origin: string, settings: typeof production | Record<string, never>) => {
    const url = new URL("/ws?room=BRANDTEST", host);
    return allowOrigin(new Request(url, { headers: { Origin: origin } }), url, settings);
  };
  expect(check(production.RELAY_CANONICAL_ORIGIN, production.RELAY_CANONICAL_ORIGIN, production)).toBe(true);
  expect(check(production.RELAY_CANONICAL_ORIGIN, preview, production)).toBe(false);
  expect(check(preview, production.RELAY_CANONICAL_ORIGIN, production)).toBe(false);
  expect(check(preview, preview, production)).toBe(false);
  expect(check(preview, preview, {})).toBe(true);
  expect(check(preview, production.RELAY_CANONICAL_ORIGIN, {})).toBe(false);
});

test("real sockets preserve same-invitation occupancy and drawing sequence across hibernation", async () => {
  const session = "HIBERNATION";
  const alice = await connect(session, "Alice");
  const bob = await connect(session, "Bob");
  const isolated = await connect("ISOLATION", "Isolated");
  alice.send({ t: "join", room: 0 });
  await alice.next("joined");
  bob.send({ t: "join", room: 0 });
  const joined = await bob.next("joined");
  expect(joined.members.map(({ id }) => id).sort()).toEqual([alice.welcome.you.id, bob.welcome.you.id].sort());
  isolated.send({ t: "join", room: 0 });
  expect((await isolated.next("joined")).members).toEqual([isolated.welcome.you]);

  const room = env.PRIVATE_ROOMS.getByName(session);
  await evictDurableObject(room);

  const drawing = ink();
  const { data } = drawing;
  const send = (id: string) => alice.send({ t: "send", id, ...drawing });
  const firstId = "drawing-first";
  send(firstId);
  const first = (await bob.next("message", ({ msg }) => msg.id === firstId)).msg;
  expect(first).toMatchObject({ data, room: 0, from: { id: alice.welcome.you.id } });
  expect(await alice.next("ack", ({ id }) => id === firstId)).toMatchObject({ seq: first.seq });
  isolated.send({ t: "ping", n: 1 });
  await isolated.next("pong", ({ n }) => n === 1);
  expect(isolated.frames.some(({ t }) => t === "message")).toBe(false);

  const bobClosed = new Promise<void>((resolve) => bob.socket.addEventListener("close", () => resolve(), { once: true }));
  bob.socket.close(1000, "Reconnect");
  await bobClosed;
  const secondId = "drawing-second";
  send(secondId);
  const secondAck = await alice.next("ack", ({ id }) => id === secondId);
  expect(secondAck.seq).toBeGreaterThan(first.seq);
  await evictDurableObject(room);

  const resumed = await connect(session, "Bob", bob.welcome.resume);
  expect(resumed.welcome.you.id).toBe(bob.welcome.you.id);
  resumed.send({ t: "join", room: 0, since: first.seq });
  expect(await resumed.next("message", ({ msg }) => msg.id === secondId)).toMatchObject({ msg: { data, seq: secondAck.seq } });
  resumed.send({ t: "ping", n: 2 });
  await resumed.next("pong", ({ n }) => n === 2);
  expect(resumed.frames.filter(({ t }) => t === "message")).toHaveLength(1);

  const newGuest = await connect(session, "New guest");
  newGuest.send({ t: "join", room: 0, since: 0 });
  await newGuest.next("joined");
  newGuest.send({ t: "ping", n: 3 });
  await newGuest.next("pong", ({ n }) => n === 3);
  expect(newGuest.frames.some(({ t }) => t === "message")).toBe(false);
});

test("the native alarm clears stored invitation data after the final seat expires", { timeout: 25_000 }, async () => {
  const session = "ALARM-CLEANUP";
  const guest = await connect(session, "Cleanup");
  guest.send({ t: "join", room: 0 });
  await guest.next("joined");
  guest.send({ t: "send", id: "cleanup-drawing", ...ink() });
  await guest.next("ack");
  const room = env.PRIVATE_ROOMS.getByName(session);
  const storage = () => runInDurableObject(room, async (_object, state) => ({
    hasRoom: state.storage.kv.get("private-room") === true,
    hasRows: state.storage.sql.exec("SELECT name FROM sqlite_schema WHERE name = 'room_state'").toArray().length === 1,
    alarm: await state.storage.getAlarm(),
  }));
  expect(await storage()).toMatchObject({ hasRoom: true, hasRows: true });
  const closed = new Promise<void>((resolve) => guest.socket.addEventListener("close", () => resolve(), { once: true }));
  guest.socket.close(1000, "Leave");
  await closed;
  await expect.poll(async () => (await storage()).alarm).not.toBeNull();
  // Observe storage directly. Requesting room diagnostics could perform cleanup
  // itself and hide a broken idle alarm.
  await expect.poll(storage, { timeout: RESUME_GRACE_MS + 5_000, interval: 250 }).toEqual({
    hasRoom: false, hasRows: false, alarm: null,
  });
});
