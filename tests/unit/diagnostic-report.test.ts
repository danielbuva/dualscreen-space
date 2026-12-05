import { afterEach, expect, it, vi } from "vitest";
import { diagnosticStack, registerDiagnosticReports, submitDiagnostic } from "../../client/src/diagnostics/report";
import { DIAGNOSTIC_FRAME_LIMIT, DIAGNOSTIC_REPORT_PATH, parseDiagnosticReport } from "../../shared/src/diagnosticReport";

const origin = "https://dualscreen.space";
const stack = [
  "Error: PRIVATE nickname, invite, game.nds and save contents",
  `    at privateFunction (${origin}/assets/index-AbCd1234.js:4:15436)`,
  `privateFunction@${origin}/assets/Stage-AbCd1234.js:81:2`,
  `    at library (${origin}/assets/GameHost-AbCd1234.js:42:2)`,
  "    at thirdParty (https://other.example/assets/index-AbCd1234.js:42:2)",
  `    at invalid (${origin}/assets/index-AbCd1234.js?s=PRIVATE:1:2)`,
  `    at invalid (${origin}/assets/index-AbCd1234.js#PRIVATE:1:2)`,
  `    at invalid (${origin}/assets/index-AbCd1234.js:1:1000001)`,
  `    at invalid (${origin}/assets/index-AbCd1234.js:200001:2)`,
  "    at invalid (https://PRIVATE@dualscreen.space/assets/index-AbCd1234.js:1:2)",
  "    at invalid (file:///Users/private/library.nds:1:2)",
].join("\n");

const reduced = [{ group: "app", line: 4, column: 15436 }, { group: "console", line: 81, column: 2 }];
const valid = { category: "runtime", browser: "Chrome", model: "lite", preset: "auto", stack: reduced };

afterEach(() => vi.unstubAllGlobals());

it("projects only approved app frames from Chrome and Safari style stacks", () => {
  expect(diagnosticStack(stack, origin)).toEqual(reduced);
  expect(diagnosticStack("Error: PRIVATE", origin)).toEqual([]);
  expect(diagnosticStack(Array(24).fill(`    at work (${origin}/assets/index-AbCd1234.js:1:3)`).join("\n"), origin))
    .toHaveLength(DIAGNOSTIC_FRAME_LIMIT);
});

it("rejects fields and stack entries outside the storage schema", () => {
  expect(parseDiagnosticReport(valid)).toEqual(valid);
  for (const invalid of [
    { ...valid, build: "PRIVATE" }, { ...valid, message: "PRIVATE" }, { ...valid, browser: "Chrome PRIVATE" },
    { ...valid, category: "PRIVATE" }, { ...valid, model: "PRIVATE" }, { ...valid, preset: "PRIVATE" },
    { ...valid, stack: [{ ...valid.stack[0], url: `${origin}/?s=PRIVATE` }] },
    { ...valid, stack: [{ ...valid.stack[0], group: "PRIVATE" }] },
    { ...valid, stack: [{ ...valid.stack[0], line: "123 PRIVATE" }] },
    { ...valid, stack: [...Array(DIAGNOSTIC_FRAME_LIMIT + 1).fill(valid.stack[0])] },
  ]) expect(parseDiagnosticReport(invalid)).toBeNull();
});

it("posts exactly the normalized report without credentials, a referer, or raw browser strings", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("location", { origin, href: `${origin}/?s=PRIVATE` });
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 PRIVATE-HARDWARE Chrome/145.0 Safari/537.36" });
  await submitDiagnostic("runtime", "Error: PRIVATE and no app frames");
  expect(fetch).not.toHaveBeenCalled();
  await submitDiagnostic("runtime", stack);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(origin + DIAGNOSTIC_REPORT_PATH, {
    method: "POST", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
    cache: "no-store", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...valid, model: "phat" }),
  });
  expect(new Request(...fetch.mock.calls[0]).mode).toBe("cors");
});

it("sends at most one diagnostic from a sampled page", () => {
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  const handlers = new Map<string, (event: { error?: Error; reason?: Error }) => void>();
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("location", { origin });
  vi.stubGlobal("navigator", { userAgent: "Chrome/145.0" });
  vi.stubGlobal("window", { addEventListener: (name: string, listener: (event: { error?: Error; reason?: Error }) => void) => handlers.set(name, listener) });
  const error = new Error("PRIVATE");
  error.stack = stack;
  registerDiagnosticReports();
  handlers.get("error")!({ error });
  handlers.get("unhandledrejection")!({ reason: error });
  expect(send).toHaveBeenCalledTimes(1);
});
