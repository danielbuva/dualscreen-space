import { register } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { normalizeFeedbackDescription, PREVIEW_FEEDBACK_LABEL, PREVIEW_FEEDBACK_REPORT } from "../../shared/src/feedback";

const modules = import.meta.glob("../../convex/**/*.{ts,js}");
const secret = "a".repeat(64);
const previewSecret = "c".repeat(64);
const now = new Date("2026-01-02T03:04:05Z");
const validReport = {
  category: "bug",
  description: "The controller button keeps scrolling the settings list.",
  acknowledgePublic: true,
  diagnostics: {
    browser: "Safari", browserMajor: 18, view: "3d", model: "lite", graphics: "auto",
    modelDetail: "final", frameCap: 60, domReadyMs: 700, recentErrors: ["renderer"],
  },
};
const requestId = (number: number) => number.toString(16).padStart(32, "0");
const github = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

function setup() {
  const t = convexTest(schema, modules);
  register(t);
  return t;
}

function http(t: ReturnType<typeof setup>, path: string, body?: unknown, bearer = secret) {
  return t.fetch(`/feedback/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
}

function submit(t: ReturnType<typeof setup>, id: number, report: unknown = validReport, bucket = "0a") {
  return http(t, "submit", { requestId: requestId(id), bucket, report });
}

describe("feedback submission", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubEnv("FEEDBACK_SECRET", secret);
    vi.stubEnv("RELAY_SECRET", "b".repeat(64));
    vi.stubEnv("GITHUB_ISSUES_TOKEN", "mock-issues-token");
    vi.stubGlobal("fetch", github);
    github.mockResolvedValue(new Response(null, { status: 201 }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    github.mockReset();
  });

  it("says why it refuses without revealing the configured secret", async () => {
    const t = setup();
    const reason = async () => (await (await http(t, "availability")).json()).reason;
    const configured = process.env.FEEDBACK_SECRET!;
    vi.stubEnv("FEEDBACK_SECRET", `${configured}\n`);
    expect(await reason()).toBe("secret_malformed");
    vi.stubEnv("FEEDBACK_SECRET", configured);
    vi.stubEnv("RELAY_SECRET", configured);
    expect(await reason()).toBe("secret_reused");
    vi.stubEnv("RELAY_SECRET", "e".repeat(64));
    vi.stubEnv("FEEDBACK_SECRET", "");
    expect(await reason()).toBe("secret_missing");
  });

  it("requires its own bearer and a configured server token", async () => {
    const t = setup();
    const wrong = await http(t, "availability", undefined, "b".repeat(64));
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ available: false, reason: "secret_mismatch" });
    vi.stubEnv("DUALSCREEN_RESTORE_MODE", "true");
    expect(await (await http(t, "availability")).json()).toEqual({ available: false, reason: "restore_mode" });
    expect((await submit(t, 1)).status).toBe(503);
    vi.stubEnv("DUALSCREEN_RESTORE_MODE", "false");
    vi.stubEnv("GITHUB_ISSUES_TOKEN", "");
    expect(await (await http(t, "availability")).json()).toEqual({ available: false, reason: "github_token_missing" });
    expect((await submit(t, 1)).status).toBe(503);
    vi.stubEnv("FEEDBACK_SECRET", "b".repeat(64));
    expect((await http(t, "availability", undefined, "b".repeat(64))).status).toBe(401);
    expect(github).not.toHaveBeenCalled();
  });

  it("publishes one fixed-destination issue and expires its receipt", async () => {
    const t = setup();
    expect(await (await http(t, "availability")).json()).toEqual({ available: true });
    expect(await (await submit(t, 1)).json()).toEqual({ status: "submitted" });
    expect(github).toHaveBeenCalledTimes(1);
    const [target, request] = github.mock.calls[0];
    expect(target).toBe("https://api.github.com/repos/danielbuva/dualscreen-space/issues");
    expect(request).toMatchObject({
      method: "POST", redirect: "error", headers: { Authorization: "Bearer mock-issues-token" },
    });
    const outbound = JSON.parse(request!.body as string);
    expect(outbound).toMatchObject({ title: "DualScreen Space feedback: Bug report", labels: ["bug"] });
    expect(outbound.body).toContain("    The controller button keeps scrolling the settings list.");
    expect(outbound.body).toContain('"browser": "Safari"');
    expect(outbound.body).not.toContain(requestId(1));
    expect(outbound.body).not.toContain("mock-issues-token");

    const [receipt] = await t.run((ctx) => ctx.db.query("feedbackReceipts").take(2));
    expect(receipt).toMatchObject({ state: "submitted", requestId: requestId(1), fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(Object.keys(receipt).sort()).toEqual(["_creationTime", "_id", "expiresAt", "fingerprint", "requestId", "state"]);
    vi.setSystemTime(new Date(receipt.expiresAt + 1));
    await t.mutation(internal.feedbackReceipts.expire, { receiptId: receipt._id });
    expect(await t.run((ctx) => ctx.db.get("feedbackReceipts", receipt._id))).toBeNull();
  });

  it("authenticates the preview separately, enforces the fixture and returns the one labelled issue on retry", async () => {
    const t = setup();
    vi.stubEnv("FEEDBACK_PREVIEW_SECRET", previewSecret);
    vi.stubEnv("FEEDBACK_PREVIEW_EXPIRES_AT", String(now.getTime() + 60_000));
    const probe = (id: number, report: unknown = PREVIEW_FEEDBACK_REPORT, bearer = previewSecret) =>
      http(t, "preview/submit", { requestId: requestId(id), bucket: "0a", report }, bearer);
    expect((await http(t, "preview/availability")).status).toBe(401);
    expect((await http(t, "availability", undefined, previewSecret)).status).toBe(401);
    expect(await (await http(t, "preview/availability", undefined, previewSecret)).json()).toEqual({ available: true });
    expect((await probe(1, validReport)).status).toBe(400);
    expect((await probe(2, { ...PREVIEW_FEEDBACK_REPORT, diagnostics: validReport.diagnostics })).status).toBe(400);
    expect(github).not.toHaveBeenCalled();

    github.mockResolvedValueOnce(Response.json({ number: 123, labels: [{ name: PREVIEW_FEEDBACK_LABEL }] }, { status: 201 }));
    const previewIssue = { number: 123, labelled: true };
    const responses = await Promise.all([probe(3), probe(4)]);
    const results = await Promise.all(responses.map((response) => response.json()));
    expect(results).toContainEqual({ status: "submitted", previewIssue });
    expect(JSON.parse(github.mock.calls[0][1]!.body as string)).toMatchObject({
      title: "Synthetic DualScreen Space preview feedback check", labels: [PREVIEW_FEEDBACK_LABEL],
    });
    const rotatedPreviewSecret = "d".repeat(64);
    vi.stubEnv("FEEDBACK_PREVIEW_SECRET", rotatedPreviewSecret);
    expect(await (await probe(5, PREVIEW_FEEDBACK_REPORT, rotatedPreviewSecret)).json()).toEqual({ status: "duplicate", previewIssue });
    expect(github).toHaveBeenCalledTimes(1);
    vi.setSystemTime(now.getTime() + 60_001);
    expect(await (await http(t, "preview/availability", undefined, rotatedPreviewSecret)).json()).toEqual({ available: false, reason: "preview_closed" });
    expect((await probe(6, PREVIEW_FEEDBACK_REPORT, rotatedPreviewSecret)).status).toBe(503);
  });

  it("keeps a created preview issue discoverable when GitHub omits the label", async () => {
    const t = setup();
    vi.stubEnv("FEEDBACK_PREVIEW_SECRET", previewSecret);
    vi.stubEnv("FEEDBACK_PREVIEW_EXPIRES_AT", String(now.getTime() + 60_000));
    github.mockResolvedValueOnce(Response.json({ number: 123, labels: [] }, { status: 201 }));
    const probe = (id: number) => http(t, "preview/submit", {
      requestId: requestId(id), bucket: "0a", report: PREVIEW_FEEDBACK_REPORT,
    }, previewSecret);
    const previewIssue = { number: 123, labelled: false };
    expect(await (await probe(1)).json()).toEqual({ status: "unconfirmed", previewIssue });
    expect(await (await probe(2)).json()).toEqual({ status: "duplicate", previewIssue });
    expect(github).toHaveBeenCalledTimes(1);
  });

  it("collapses concurrent duplicates and suppresses repeats after ambiguous delivery", async () => {
    const t = setup();
    const repeated = { ...validReport, description: "the controller button keeps scrolling the settings list.", diagnostics: undefined };
    const responses = await Promise.all([submit(t, 1), submit(t, 2, repeated)]);
    const statuses = await Promise.all(responses.map(async (response) => (await response.json()).status));
    expect(statuses).toContain("submitted");
    expect(statuses.some((status) => status === "duplicate" || status === "unconfirmed")).toBe(true);
    expect(await (await submit(t, 3, repeated)).json()).toEqual({ status: "duplicate" });

    github.mockRejectedValue(new Error("mock lost response"));
    const different = { ...validReport, description: "The settings confirmation flashes twice on the console." };
    expect(await (await submit(t, 4, different)).json()).toEqual({ status: "unconfirmed" });
    expect(await (await submit(t, 5, different)).json()).toEqual({ status: "unconfirmed" });
    expect(github).toHaveBeenCalledTimes(2);
  });

  it("applies a bucket and deployment cap and never forwards client-supplied destination or metadata", async () => {
    const t = setup();
    expect((await submit(t, 1, { ...validReport, labels: ["triage"] })).status).toBe(400);
    expect((await submit(t, 2, { ...validReport, diagnostics: { ...validReport.diagnostics, nickname: "Private" } })).status).toBe(400);
    expect((await submit(t, 3, { ...validReport, acknowledgePublic: false })).status).toBe(400);
    expect(github).not.toHaveBeenCalled();

    const variant = (ending: string) => ({ ...validReport, description: `The controller selection keeps scrolling in ${ending}.` });
    expect(await (await submit(t, 4, variant("configuration"))).json()).toEqual({ status: "submitted" });
    expect(await (await submit(t, 5, variant("settings"))).json()).toEqual({ status: "submitted" });
    expect(await (await submit(t, 6, variant("inspect mode"))).json()).toEqual({ status: "rate_limited" });
    expect(await (await submit(t, 7, variant("flat view"), "a1")).json()).toEqual({ status: "submitted" });
    expect(await (await submit(t, 8, variant("the orientation picker"), "a2")).json()).toEqual({ status: "submitted" });
    expect(await (await submit(t, 9, variant("another view"), "a3")).json()).toEqual({ status: "rate_limited" });
    expect(github).toHaveBeenCalledTimes(4);
  });
});

it.each([
  "The problem happened at https://example.com/?s=PRIVATE and affected scrolling.",
  "The invite code ABCDEF was visible near the selection.",
  "The console screenshot contained personal-game.nds while drawing.",
  "Please contact developer@example.com about the settings issue.",
  "The screen froze here.\n    at boot (settings.ts:59:12)",
])("rejects common private content in feedback prose", (description) => {
  expect(normalizeFeedbackDescription(description)).toBeNull();
});

it("allows an ordinary issue description about a room", () => {
  expect(normalizeFeedbackDescription("The Room A selector loses keyboard focus after entering."))
    .toBe("The Room A selector loses keyboard focus after entering.");
});
