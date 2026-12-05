import { Buffer } from "node:buffer";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  FEEDBACK_CHALLENGE_LIFETIME, FEEDBACK_MAX_REQUEST, FEEDBACK_WAIT_MS, isFeedbackResult,
  isPreviewIssueNumber, parseFeedback, PREVIEW_FEEDBACK_REPORT,
} from "../src/feedback";

const SECRET = /^[a-f0-9]{64}$/;
const CHALLENGE = /^(\d{13})\.([a-f0-9]{32})\.([a-f0-9]{64})$/;
export const FEEDBACK_PREPARE = "/api/feedback/prepare";
export const FEEDBACK_SUBMIT = "/api/feedback";
export const PREVIEW_FEEDBACK_PREPARE = "/api/feedback/preview/prepare";
export const PREVIEW_FEEDBACK_SUBMIT = "/api/feedback/preview";

export function feedbackResponse(body: unknown, status = 200, allow?: string) {
  const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (allow) headers.set("Allow", allow);
  return Response.json(body, { status, headers });
}

function feedbackBearer(request: Request, secret?: string) {
  const authorization = request.headers.get("Authorization");
  if (!secret || !SECRET.test(secret) || !authorization?.startsWith("Bearer ")) return false;
  const supplied = authorization.slice(7);
  return SECRET.test(supplied) && timingSafeEqual(Buffer.from(secret, "hex"), Buffer.from(supplied, "hex"));
}

async function readRequest(request: Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? "")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const deadline = AbortSignal.timeout(5_000);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  deadline.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let bytes = 0;
  let json = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > FEEDBACK_MAX_REQUEST) {
        cancel();
        return null;
      }
      json += decoder.decode(value, { stream: true });
    }
    return deadline.aborted ? null : JSON.parse(json + decoder.decode()) as unknown;
  } catch {
    cancel();
    return null;
  } finally {
    deadline.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

interface RelayConfiguration {
  enabled: boolean;
  siteUrl?: string;
  secret?: string;
  otherSecrets: (string | undefined)[];
  previewTrigger?: string;
  preview?: boolean;
  allowLoopback?: boolean;
}

/** Why the relay is closed, without revealing any configured value. */
function configurationProblem({ enabled, siteUrl, secret, otherSecrets }: RelayConfiguration) {
  if (!enabled) return "disabled";
  if (!secret) return "secret_missing";
  if (!SECRET.test(secret)) return "secret_malformed";
  if (otherSecrets.includes(secret)) return "secret_reused";
  return siteUrl ? "site_url_invalid" : "site_url_missing";
}

function configure({ enabled, siteUrl, secret, otherSecrets, allowLoopback }: RelayConfiguration) {
  if (!enabled || !secret || !SECRET.test(secret) || otherSecrets.includes(secret)) return null;
  try {
    const site = new URL(siteUrl ?? "");
    const local = allowLoopback && site.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname);
    if ((!local && site.protocol !== "https:") || site.pathname !== "/" || site.username || site.password || site.search || site.hash) return null;
    return { site, secret };
  } catch {
    return null;
  }
}

const digest = (secret: string, label: string, ...parts: string[]) => createHmac("sha256", secret)
  .update(JSON.stringify([label, ...parts])).digest("hex");

export function createFeedbackRelay(options: RelayConfiguration) {
  const configured = configure(options);
  const problem = configured ? undefined : configurationProblem(options);
  const { preview, previewTrigger, otherSecrets } = options;
  const hasPreviewTrigger = !!previewTrigger && !otherSecrets.includes(previewTrigger) && configured?.secret !== previewTrigger;
  let availabilityExpires = 0;
  let availabilityCheck: Promise<boolean> | undefined;
  let unavailableReason = "upstream_unreachable";

  async function call(path: "availability" | "submit", payload?: unknown) {
    const { site, secret } = configured!;
    const response = await fetch(new URL(`/feedback/${preview ? "preview/" : ""}${path}`, site), {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
      redirect: "error",
      signal: AbortSignal.timeout(path === "availability" ? 2_500 : 12_000),
    });
    const value = await response.json();
    const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    if (path === "availability") {
      const detail = typeof body.reason === "string" && /^[a-z_]{1,40}$/.test(body.reason) ? `:${body.reason}` : "";
      unavailableReason = `upstream_${response.status}${detail}`;
    }
    return body;
  }

  function available() {
    const now = Date.now();
    if (!availabilityCheck || availabilityExpires <= now) {
      availabilityExpires = now + 15_000;
      availabilityCheck = call("availability").then((value) => value.available === true, () => {
        unavailableReason = "upstream_unreachable";
        return false;
      });
    }
    return availabilityCheck;
  }

  return async (request: Request, prepare: boolean, network: string): Promise<Response> => {
    if (preview && (!configured || !hasPreviewTrigger || !feedbackBearer(request, previewTrigger))) {
      return feedbackResponse({ error: "not found" }, 404);
    }
    if (!configured) return feedbackResponse(prepare ? { available: false, reason: problem } : { status: "unavailable" }, 503);
    const { secret } = configured;
    if (prepare) {
      if (!await available()) return feedbackResponse({ available: false, reason: unavailableReason }, 503);
      const issued = String(Date.now());
      const nonce = randomBytes(16).toString("hex");
      const signature = digest(secret, "feedback-challenge", issued, nonce, network);
      return feedbackResponse({ available: true, challenge: `${issued}.${nonce}.${signature}` });
    }

    try {
      const payload = await readRequest(request);
      const fields = preview ? ["challenge", "website"] : ["challenge", "website", "report"];
      if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Object.keys(payload).every((key) => fields.includes(key))) {
        return feedbackResponse({ status: "invalid" }, 400);
      }
      const { challenge, website, report: value } = payload as Record<string, unknown>;
      if (website !== "" || typeof challenge !== "string") return feedbackResponse({ status: "invalid" }, 400);
      const stamp = CHALLENGE.exec(challenge);
      if (!stamp) return feedbackResponse({ status: "expired" }, 400);
      const [, issued, nonce, signature] = stamp;
      const expected = digest(secret, "feedback-challenge", issued, nonce, network);
      const age = Date.now() - Number(issued);
      if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex")) ||
          age < FEEDBACK_WAIT_MS || age > FEEDBACK_CHALLENGE_LIFETIME) return feedbackResponse({ status: "expired" }, 400);
      const report = parseFeedback(preview ? PREVIEW_FEEDBACK_REPORT : value);
      if (!report) return feedbackResponse({ status: "invalid" }, 400);
      // Convex receives one of 256 shared rate-limit buckets and never an address.
      const bucket = digest(secret, "feedback-quota", network).slice(0, 2);
      const result = await call("submit", { requestId: nonce, bucket, report });
      const status = isFeedbackResult(result.status) ? result.status : "unavailable";
      const issue = result.previewIssue;
      const previewIssue = preview && issue && typeof issue === "object" && "number" in issue && "labelled" in issue &&
        isPreviewIssueNumber(issue.number) && typeof issue.labelled === "boolean" ? { number: issue.number, labelled: issue.labelled } : undefined;
      return feedbackResponse({ status, ...(previewIssue && { previewIssue }) }, status === "rate_limited" ? 429 : status === "unavailable" ? 503 : 200);
    } catch {
      // The upstream may have received the request before the response was lost.
      return feedbackResponse({ status: "unconfirmed" }, 502);
    }
  };
}
