import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FEEDBACK_WAIT_MS } from "../../shared/src/feedback";
import { feedbackHandler } from "../../server/src/feedback";

const request = fetch;
const secret = "a".repeat(64);
let server: Server;
let base: string;
let time: number;

beforeEach(() => {
  time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => time);
});

async function startRelay(flag?: string) {
  const handler = feedbackHandler({
    CONVEX_SITE_URL: "http://127.0.0.1:3237", FEEDBACK_SECRET: secret, FEEDBACK_SUBMISSION: flag,
  }, "none", new Set());
  server = createServer((req, res) => void handler(req, res, req.url!));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  base = `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

it.each([undefined, "false", "1"])("keeps GitHub submission closed with configured credentials and flag %s", async (flag) => {
  await startRelay(flag);
  const outbound = vi.fn();
  vi.stubGlobal("fetch", outbound);
  for (const [path, body] of [["/api/feedback/prepare", { available: false, reason: "disabled" }], ["/api/feedback", { status: "unavailable" }]] as const) {
    const response = await request(base + path, { method: "POST", headers: { Origin: base } });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(body);
  }
  expect(outbound).not.toHaveBeenCalled();
});

it("checks origin and challenge before sending sanitized data to Convex", async () => {
  await startRelay("true");
  const outbound = vi.fn<(url: URL, options: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ available: true }))
    .mockResolvedValueOnce(Response.json({ status: "submitted", ignored: "private" }));
  vi.stubGlobal("fetch", outbound);
  const report = { category: "bug", description: "The screen stops redrawing after changing the settings.", acknowledgePublic: true };
  const send = (path: string, body: unknown, origin = base) => request(base + path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", Referer: base + "/?s=PRIVATE",
      "X-Forwarded-For": "198.51.100.10" }, body: JSON.stringify(body),
  });
  expect((await send("/api/feedback/prepare", {}, "https://other.example")).status).toBe(403);
  expect(outbound).not.toHaveBeenCalled();
  const { challenge } = await (await send("/api/feedback/prepare", {})).json() as { challenge: string };
  expect(await (await send("/api/feedback", { challenge, website: "", report })).json()).toEqual({ status: "expired" });
  time += FEEDBACK_WAIT_MS;
  expect(await (await send("/api/feedback", { challenge, website: "bot", report })).json()).toEqual({ status: "invalid" });
  expect(outbound).toHaveBeenCalledTimes(1);
  expect(await (await send("/api/feedback", { challenge, website: "", report })).json()).toEqual({ status: "submitted" });
  expect(outbound).toHaveBeenCalledTimes(2);
  const [url, forwarded] = outbound.mock.calls[1];
  expect(url.toString()).toBe("http://127.0.0.1:3237/feedback/submit");
  expect(forwarded.headers).toEqual({ Authorization: `Bearer ${secret}`, "Content-Type": "application/json" });
  expect(JSON.parse(forwarded.body as string)).toEqual({
    requestId: expect.stringMatching(/^[a-f0-9]{32}$/), bucket: expect.stringMatching(/^[a-f0-9]{2}$/), report,
  });
  expect(forwarded.body).not.toContain("PRIVATE");
  expect(forwarded.body).not.toContain("198.51.100.10");
});
