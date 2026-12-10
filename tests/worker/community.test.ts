import { env } from "cloudflare:workers";
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import worker from "../../worker/src/index";
import { COMMUNITY_API_PATH, COMMUNITY_USER_AGENT } from "../../shared/src/community";

const ORIGIN = "https://dualscreen.test";
const SHARED_KEY = `rxm_${"s".repeat(24)}`;
const PERSON = `rxm_${"p".repeat(24)}`;
const UPSTREAM = "https://reximemo.invalid";
let address = 0;

type Init = { method?: string; body?: unknown; token?: string; origin?: string | null; site?: string | null; ip?: string; type?: string };

function call(path: string, init: Init = {}, bindings: Partial<typeof env> = {}) {
  const headers: Record<string, string> = { "CF-Connecting-IP": init.ip ?? `198.51.100.${++address % 250}` };
  if (init.origin !== null && (init.origin || init.method === "POST")) headers.Origin = init.origin ?? ORIGIN;
  if (init.site !== null) headers["Sec-Fetch-Site"] = init.site ?? "same-origin";
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let body: string | undefined;
  if (init.body !== undefined) {
    body = JSON.stringify(init.body);
    headers["Content-Type"] = init.type ?? "application/json";
    headers["Content-Length"] = String(new TextEncoder().encode(body).length);
  }
  return worker.fetch(new Request(`${ORIGIN}${COMMUNITY_API_PATH}${path}`, { method: init.method ?? "GET", headers, body }), {
    ...env, REXIMEMO_API_KEY: SHARED_KEY, REXIMEMO_ORIGIN: UPSTREAM, ...bindings,
  } as never);
}

function upstream(respond: (request: Request) => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const seen: Request[] = [];
  const outbound = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    seen.push(request);
    return respond(request);
  });
  vi.stubGlobal("fetch", outbound);
  return seen;
}

// The gate keeps its budget and pause in memory; evicting it starts each test fresh.
beforeEach(() => evictDurableObject(env.COMMUNITY_GATE!.getByName("reximemo")).catch(() => { /* Not running yet. */ }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("relays an allowed read with the shared key, a clean query and no caching", async () => {
  const seen = upstream(() => new Response(JSON.stringify({ ok: true, flipnotes: [] }), {
    headers: { "Content-Type": "application/json", "Set-Cookie": "tracking=1", "Cache-Control": "public, max-age=600" },
  }));
  const response = await call("/flipnotes?sort=hot&page=2&per_page=24&download=1&utm=x");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, flipnotes: [] });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(seen).toHaveLength(1);
  const [request] = seen;
  expect(request.url).toBe(`${UPSTREAM}/api/v1/flipnotes?page=2&per_page=24&sort=hot`);
  expect(request.headers.get("Authorization")).toBe(`Bearer ${SHARED_KEY}`);
  expect(request.headers.get("User-Agent")).toBe(COMMUNITY_USER_AGENT);
  expect(request.headers.get("Cookie")).toBeNull();
  expect(request.headers.get("CF-Connecting-IP")).toBeNull();
});

test("plays a file as a view and streams binary responses through", async () => {
  const bytes = new Uint8Array([0x50, 0x41, 0x52, 0x41]);
  const seen = upstream(() => new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } }));
  const response = await call("/flipnotes/f_wegFApKDv6z/file.ppm?download=1");
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect(seen[0].url).toBe(`${UPSTREAM}/api/v1/flipnotes/f_wegFApKDv6z/file.ppm`);
});

test("refuses paths, methods and parameters Flipbook doesn't use", async () => {
  const seen = upstream();
  expect((await call("/me/settings")).status).toBe(404);
  expect((await call("/flipnotes/f_1%2Fcomments")).status).toBe(404);
  expect((await call("/users/u_1/followers")).status).toBe(404);
  expect((await call("/flipnotes", { method: "POST", body: {} })).status).toBe(405);
  const del = await call("/flipnotes/f_1", { method: "DELETE" });
  expect(del.status).toBe(405);
  expect(del.headers.get("Allow")).toBe("GET");
  expect((await call("/flipnotes?sort=everything")).status).toBe(400);
  expect((await call("/flipnotes?per_page=500")).status).toBe(400);
  expect((await call(`/search?q=${"a".repeat(101)}`)).status).toBe(400);
  expect(seen).toHaveLength(0);
});

test("only the site's own pages can use the relay", async () => {
  const seen = upstream();
  expect((await call("/flipnotes", { origin: "https://elsewhere.example" })).status).toBe(403);
  expect((await call("/flipnotes", { site: "cross-site" })).status).toBe(403);
  expect((await call("/flipnotes/f_1/favorite", { method: "POST", body: { enabled: true }, token: PERSON, origin: "https://elsewhere.example" })).status).toBe(403);
  expect(seen).toHaveLength(0);
  expect((await call("/flipnotes", { site: null })).status).toBe(200);
});

test("a person's own credential is used only for their account and actions", async () => {
  const seen = upstream();
  // Public lists always use the shared key, even when signed in.
  await call("/flipnotes", { token: PERSON });
  expect(seen.at(-1)!.headers.get("Authorization")).toBe(`Bearer ${SHARED_KEY}`);
  // A Flipnote's page shows their own favourite, so it reads with their credential.
  await call("/flipnotes/f_1", { token: PERSON });
  expect(seen.at(-1)!.headers.get("Authorization")).toBe(`Bearer ${PERSON}`);
  await call("/flipnotes/f_1");
  expect(seen.at(-1)!.headers.get("Authorization")).toBe(`Bearer ${SHARED_KEY}`);
  // Actions and the account need their own credential and never fall back to the shared key.
  const count = seen.length;
  expect((await call("/me")).status).toBe(401);
  expect((await call("/flipnotes/f_1/stars", { method: "POST", body: { color: "yellow", amount: 1 } })).status).toBe(401);
  expect((await call("/users/u_1/follow", { method: "POST", body: { enabled: true }, token: "rxm_bad key" })).status).toBe(401);
  expect(seen).toHaveLength(count);
  const star = await call("/flipnotes/f_1/stars", { method: "POST", body: { color: "yellow", amount: 1 }, token: PERSON });
  expect(star.status).toBe(200);
  const sent = seen.at(-1)!;
  expect(sent.method).toBe("POST");
  expect(sent.headers.get("Authorization")).toBe(`Bearer ${PERSON}`);
  expect(await sent.json()).toEqual({ color: "yellow", amount: 1 });
  // The login-code exchange sends no key at all.
  await call("/auth/login-code", { method: "POST", body: { code: "RM-ABCD-EFGH-JKLM" }, token: PERSON });
  expect(seen.at(-1)!.headers.get("Authorization")).toBeNull();
});

test("rejects bodies that aren't small JSON objects", async () => {
  const seen = upstream();
  expect((await call("/auth/login-code", { method: "POST", body: { code: "x" }, type: "text/plain" })).status).toBe(415);
  expect((await call("/auth/login-code", { method: "POST", body: ["RM"] })).status).toBe(400);
  expect((await call("/flipnotes/f_1/comments", { method: "POST", body: { text: "x".repeat(3000) }, token: PERSON })).status).toBe(400);
  expect(seen).toHaveLength(0);
});

test("answers 503 without the key, and never sends a malformed one", async () => {
  const seen = upstream();
  expect((await call("/flipnotes", {}, { REXIMEMO_API_KEY: undefined })).status).toBe(503);
  expect((await call("/flipnotes", {}, { REXIMEMO_API_KEY: "  \n" })).status).toBe(503);
  expect((await call("/flipnotes", {}, { REXIMEMO_API_KEY: "rxm_has a space" })).status).toBe(503);
  expect(seen).toHaveLength(0);
});

test("accepts any key RexiMemo might issue, trimmed of stray whitespace", async () => {
  // RexiMemo documents only the rxm_ prefix; a key may use other characters or be pasted with a line break.
  for (const issued of ["rxm_Ab.Cd+Ef/Gh=Ij~Kl", `rxm_${"k".repeat(300)}`]) {
    const seen = upstream();
    const response = await call("/flipnotes", {}, { REXIMEMO_API_KEY: ` ${issued}\n` });
    expect(response.status).toBe(200);
    expect(seen[0].headers.get("Authorization")).toBe(`Bearer ${issued}`);
    vi.unstubAllGlobals();
  }
});

test("limits each visitor to about 30 requests a minute", async () => {
  upstream();
  const ip = "203.0.113.200";
  const statuses: number[] = [];
  // A person's own account reads, so the shared key's budget doesn't interfere.
  for (let i = 0; i < 30; i++) statuses.push((await call("/me", { ip, token: PERSON })).status);
  expect(statuses.every((status) => status === 200)).toBe(true);
  const limited = await call("/me", { ip, token: PERSON });
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect((await call("/me", { ip: "203.0.113.201", token: PERSON })).status).toBe(200);
});

test("keeps the shared key under RexiMemo's limit in any 60 seconds, across all visitors", async () => {
  const seen = upstream();
  let now = Date.UTC(2026, 11, 8, 12);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const statuses: number[] = [];
  // Every request comes from a different visitor; the gate still holds the key's pace.
  for (let i = 0; i < 111; i++) statuses.push((await call("/flipnotes/f_1/thumbnail.png")).status);
  expect(statuses.filter((status) => status === 200)).toHaveLength(110);
  const refused = await call("/flipnotes/f_1/thumbnail.png");
  expect(refused.status).toBe(429);
  expect(refused.headers.get("Retry-After")).toBe("60");
  // A full burst, then nothing new until its first request is a minute old: no minute admits more than 110.
  now += 59_000;
  expect((await call("/flipnotes/f_1/thumbnail.png")).status).toBe(429);
  now += 1_000;
  expect((await call("/flipnotes/f_1/thumbnail.png")).status).toBe(200);
  expect(seen).toHaveLength(111);
});

test("after RexiMemo answers 429, every visitor waits out its Retry-After", async () => {
  let limited = true;
  const seen = upstream(() => limited
    ? Response.json({ ok: false, error: "rate_limited" }, { status: 429, headers: { "Retry-After": "7" } })
    : Response.json({ ok: true }));
  const first = await call("/channels");
  expect(first.status).toBe(429);
  expect(first.headers.get("Retry-After")).toBe("7");
  limited = false;
  const other = await call("/channels");
  expect(other.status).toBe(429);
  expect(Number(other.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(seen).toHaveLength(1);
  // A person's own actions aren't held by the shared key's pause.
  expect((await call("/users/u_1/follow", { method: "POST", body: { enabled: true }, token: PERSON })).status).toBe(200);
});

test("treats redirects and network failures as unreachable", async () => {
  upstream(() => new Response(null, { status: 302, headers: { Location: "https://elsewhere.example/" } }));
  expect((await call("/channels/c_1")).status).toBe(502);
  upstream(() => { throw new TypeError("network"); });
  expect((await call("/channels/c_1")).status).toBe(502);
});
