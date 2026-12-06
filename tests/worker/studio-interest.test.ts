import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { expect, test } from "vitest";
import { STUDIO_INTEREST_PATH, STUDIO_VOTER_HEADER } from "../../shared/src/studioInterest";
import { NEW_VOTES_PER_NETWORK_DAY, STUDIO_INTEREST_NAME } from "../../worker/src/StudioInterest";

const ORIGIN = "https://dualscreen.test";
let next = 0;
const token = () => (++next).toString(16).padStart(32, "0");

function call(method: "GET" | "POST", options: { voter?: string; body?: unknown; origin?: string | null; ip?: string; type?: string } = {}) {
  const headers: Record<string, string> = { "CF-Connecting-IP": options.ip ?? "198.51.100.7" };
  if (options.origin !== null) headers.Origin = options.origin ?? ORIGIN;
  if (options.voter) headers[STUDIO_VOTER_HEADER] = options.voter;
  if (method === "POST") headers["Content-Type"] = options.type ?? "application/json";
  return exports.default.fetch(new Request(new URL(STUDIO_INTEREST_PATH, ORIGIN), {
    method, headers, body: method === "POST" ? JSON.stringify(options.body ?? { interested: true }) : undefined,
  }));
}

test("counts each browser once and lets it withdraw", async () => {
  const before = await (await call("GET")).json<{ count: number }>();
  const voter = token();
  const added = await call("POST", { voter, ip: "203.0.113.1" });
  expect(added.status).toBe(200);
  expect(added.headers.get("Cache-Control")).toBe("no-store");
  expect(await added.json()).toEqual({ count: before.count + 1, interested: true });

  // A repeated vote does not count twice.
  expect(await (await call("POST", { voter, ip: "203.0.113.1" })).json()).toEqual({ count: before.count + 1, interested: true });
  expect(await (await call("GET", { voter })).json()).toEqual({ count: before.count + 1, interested: true });
  expect(await (await call("GET", { voter: token() })).json()).toEqual({ count: before.count + 1, interested: false });

  expect(await (await call("POST", { voter, body: { interested: false } })).json()).toEqual({ count: before.count, interested: false });
  expect(await (await call("GET", { voter })).json()).toEqual({ count: before.count, interested: false });
});

test("caps new votes from one network per day", async () => {
  const ip = "2001:db8:1:2::9";
  const voters = Array.from({ length: NEW_VOTES_PER_NETWORK_DAY }, token);
  for (const voter of voters) expect((await call("POST", { voter, ip })).status).toBe(200);
  // Another address in the same /64 shares the bucket.
  expect((await call("POST", { voter: token(), ip: "2001:db8:1:2::abcd" })).status).toBe(429);
  expect((await call("POST", { voter: token(), ip: "2001:db8:9:9::1" })).status).toBe(200);
  // Taking a vote back the same day frees one slot, and only one.
  const { count } = await (await call("GET")).json<{ count: number }>();
  expect((await call("POST", { voter: voters[0], ip, body: { interested: false } })).status).toBe(200);
  expect((await call("POST", { voter: voters[0], ip, body: { interested: false } })).status).toBe(200);
  expect(await (await call("POST", { voter: token(), ip })).json()).toEqual({ count, interested: true });
  expect((await call("POST", { voter: token(), ip })).status).toBe(429);
});

test("refunds a same-day withdrawal to the network the vote was counted in", async () => {
  const home = "2001:db8:a:1::1", away = "2001:db8:b:1::1";
  const voters = Array.from({ length: NEW_VOTES_PER_NETWORK_DAY }, token);
  for (const voter of voters) expect((await call("POST", { voter, ip: home })).status).toBe(200);
  for (let vote = 0; vote < NEW_VOTES_PER_NETWORK_DAY; vote++) expect((await call("POST", { voter: token(), ip: away })).status).toBe(200);
  // Withdrawn from the other network: the home network gets its slot back, the other doesn't.
  expect((await call("POST", { voter: voters[0], ip: away, body: { interested: false } })).status).toBe(200);
  expect((await call("POST", { voter: token(), ip: away })).status).toBe(429);
  expect((await call("POST", { voter: token(), ip: home })).status).toBe(200);
  expect((await call("POST", { voter: token(), ip: home })).status).toBe(429);
});

test("counts overlapping votes from one new browser once, without errors", async () => {
  const before = await (await call("GET")).json<{ count: number }>();
  const voter = token();
  const replies = await Promise.all(Array.from({ length: 4 }, () => call("POST", { voter, ip: "203.0.113.90" })));
  expect(replies.map((reply) => reply.status)).toEqual([200, 200, 200, 200]);
  for (const reply of replies) expect(await reply.json()).toEqual({ count: before.count + 1, interested: true });
  // Only one network slot was used.
  const others = Array.from({ length: NEW_VOTES_PER_NETWORK_DAY - 1 }, token);
  for (const other of others) expect((await call("POST", { voter: other, ip: "203.0.113.90" })).status).toBe(200);
  expect((await call("POST", { voter: token(), ip: "203.0.113.90" })).status).toBe(429);
});

test("an alarm at the next UTC midnight deletes earlier days' salts, buckets and links", async () => {
  const counter = env.STUDIO_INTEREST!.getByName(STUDIO_INTEREST_NAME);
  const voter = token();
  expect((await call("POST", { voter, ip: "192.0.2.44" })).status).toBe(200);
  const today = Math.floor(Date.now() / 86_400_000);
  expect(await runInDurableObject(counter, (_instance, state) => state.storage.getAlarm())).toBe((today + 1) * 86_400_000);

  // Make today's records look like yesterday's, as they will once midnight passes.
  const rows = (state: DurableObjectState) => ({
    salts: state.storage.sql.exec("SELECT COUNT(*) AS n FROM salts").one().n,
    buckets: state.storage.sql.exec("SELECT COUNT(*) AS n FROM network_days").one().n,
    links: state.storage.sql.exec("SELECT COUNT(*) AS n FROM voters WHERE bucket_hash IS NOT NULL").one().n,
  });
  const before = await runInDurableObject(counter, (_instance, state) => {
    state.storage.sql.exec("UPDATE salts SET day = day - 1");
    state.storage.sql.exec("UPDATE network_days SET day = day - 1");
    state.storage.sql.exec("UPDATE voters SET day = day - 1 WHERE bucket_hash IS NOT NULL");
    return rows(state);
  });
  expect(before.salts).toBeGreaterThan(0);
  expect(before.buckets).toBeGreaterThan(0);
  expect(before.links).toBeGreaterThan(0);
  const { count } = await (await call("GET")).json<{ count: number }>();

  expect(await runDurableObjectAlarm(counter)).toBe(true);
  expect(await runInDurableObject(counter, (_instance, state) => rows(state))).toEqual({ salts: 0, buckets: 0, links: 0 });
  // No writes since, so nothing is left to schedule. The votes themselves stay counted.
  expect(await runInDurableObject(counter, (_instance, state) => state.storage.getAlarm())).toBeNull();
  expect(await (await call("GET", { voter })).json()).toEqual({ count, interested: true });
});

test("rejects cross-site writes, bad tokens and malformed bodies", async () => {
  expect((await call("POST", { voter: token(), origin: "https://other.example" })).status).toBe(403);
  expect((await call("POST", { voter: token(), origin: null })).status).toBe(403);
  expect((await call("GET", { origin: "https://other.example" })).status).toBe(403);
  expect((await call("GET", { origin: null })).status).toBe(200);
  expect((await call("POST", { voter: "PRIVATE" })).status).toBe(400);
  expect((await call("POST")).status).toBe(400);
  expect((await call("POST", { voter: token(), body: { interested: "yes" } })).status).toBe(400);
  expect((await call("POST", { voter: token(), type: "text/plain" })).status).toBe(415);
  const put = await exports.default.fetch(new Request(new URL(STUDIO_INTEREST_PATH, ORIGIN), { method: "PUT", headers: { Origin: ORIGIN } }));
  expect(put.status).toBe(405);
});
