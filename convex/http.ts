import { isRateLimitError } from "@convex-dev/rate-limiter";
import { httpRouter, type FunctionArgs } from "convex/server";
import { ConvexError } from "convex/values";
import { FEEDBACK_MAX_REQUEST, isPreviewFeedback, parseFeedback } from "../shared/src/feedback";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import { feedbackPreviewOpen } from "./feedback";
import { digestIsValid, restoreMode } from "./model/policy";

const MAX_REQUEST_BYTES = 16_384;

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function authenticated(request: Request, configured = env.RELAY_SECRET) {
  const header = request.headers.get("Authorization");
  if (!configured || !digestIsValid(configured) || !header?.startsWith("Bearer ")) return false;
  const supplied = header.slice(7);
  if (!digestIsValid(supplied)) return false;
  let difference = 0;
  for (let index = 0; index < configured.length; index++) {
    difference |= configured.charCodeAt(index) ^ supplied.charCodeAt(index);
  }
  return difference === 0;
}

async function readBody(request: Request, maxBytes = MAX_REQUEST_BYTES): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? "")) {
    throw new ConvexError({ code: "bad_request" });
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ConvexError({ code: "bad_request" });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new ConvexError({ code: "too_large" });
      }
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch (error) {
    if (error instanceof ConvexError) throw error;
    throw new ConvexError({ code: "bad_request" });
  } finally {
    reader.releaseLock();
  }
}

const statuses: Readonly<Record<string, number>> = {
  bad_drawing: 400,
  invalid_name: 400,
  filtered_text: 400,
  rename_required: 409,
  appeal_unavailable: 409,
  muted: 403,
  banned: 403,
  posting_cooldown: 429,
  bad_request: 400,
  invalid_credential: 401,
  invalid_target: 409,
  disabled: 503,
  held: 403,
  suspended: 403,
  not_in_room: 409,
  rules_required: 409,
  conflict: 409,
  drawing_removed: 409,
  expired: 409,
  full: 409,
  enrollment_cooldown: 429,
  case_full: 409,
  preference_limit: 409,
  too_large: 413,
};

const relay = httpAction(async (ctx, request) => {
  if (!authenticated(request)) return respond({ error: "unauthorized" }, 401);
  try {
    const body = await readBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ error: "bad_request" }, 400);
    }
    switch (new URL(request.url).pathname) {
      case "/public-relay/enroll":
        return respond({ guestId: await ctx.runMutation(internal.relay.enroll, body as FunctionArgs<typeof internal.relay.enroll>) });
      case "/public-relay/join":
        return respond(await ctx.runMutation(internal.relay.join, body as FunctionArgs<typeof internal.relay.join>));
      case "/public-relay/heartbeat":
        return respond(await ctx.runMutation(internal.relay.heartbeat, body as FunctionArgs<typeof internal.relay.heartbeat>));
      case "/public-relay/leave":
        return respond(await ctx.runMutation(internal.relay.leave, body as FunctionArgs<typeof internal.relay.leave>));
      case "/public-relay/drawing":
        return respond(await ctx.runMutation(internal.relay.recordDrawing, body as FunctionArgs<typeof internal.relay.recordDrawing>));
      case "/public-relay/replay":
        return respond(await ctx.runQuery(internal.relay.replay, {
          ...(body as FunctionArgs<typeof internal.relay.replay>),
          now: Date.now(),
        }));
      case "/public-relay/visibility":
        return respond(await ctx.runQuery(internal.relay.visibilityRevision, {}));
      case "/public-relay/discover":
        return respond(await ctx.runQuery(internal.publicRooms.discover, {}));
      case "/public-relay/preferences":
        return respond(await ctx.runQuery(internal.publicRooms.preferences, body as FunctionArgs<typeof internal.publicRooms.preferences>));
      case "/public-relay/preference":
        return respond(await ctx.runMutation(internal.publicRooms.setPreference, body as FunctionArgs<typeof internal.publicRooms.setPreference>));
      case "/public-relay/report":
        return respond(await ctx.runMutation(internal.publicRooms.report, body as FunctionArgs<typeof internal.publicRooms.report>));
      case "/public-relay/appeal":
        return respond(await ctx.runMutation(internal.publicRooms.appeal, body as FunctionArgs<typeof internal.publicRooms.appeal>));
      case "/public-relay/alerts":
        return respond(await ctx.runMutation(internal.relay.claimAlerts, body as FunctionArgs<typeof internal.relay.claimAlerts>));
      case "/public-relay/ack-alert":
        return respond(await ctx.runMutation(internal.relay.ackAlerts, body as FunctionArgs<typeof internal.relay.ackAlerts>));
      case "/public-relay/erase":
        if (!("credential" in body) || typeof body.credential !== "string" || Object.keys(body).length !== 1) {
          return respond({ error: "bad_request" }, 400);
        }
        return respond(await ctx.runMutation(internal.publicGuestData.erase, { credential: body.credential }));
      default:
        return respond({ error: "not_found" }, 404);
    }
  } catch (error) {
    if (isRateLimitError(error)) return respond({ error: "rate_limited", retryAfter: error.data.retryAfter }, 429);
    if (error instanceof ConvexError && typeof error.data === "object" && error.data !== null && "code" in error.data) {
      const code = error.data.code;
      if (typeof code === "string" && Object.hasOwn(statuses, code)) return respond({ error: code }, statuses[code]);
    }
    if (error instanceof Error && error.message.includes("ArgumentValidationError")) {
      return respond({ error: "bad_request" }, 400);
    }
    return respond({ error: "unavailable" }, 500);
  }
});

/** Why a feedback call is refused (null when authorized), without revealing any configured value. */
function feedbackRefusal(request: Request, preview: boolean) {
  // An absent feedback key must never fall back to the moderation relay key.
  const normal = env.FEEDBACK_SECRET;
  const probe = env.FEEDBACK_PREVIEW_SECRET;
  const secret = preview ? probe : normal;
  if (!secret) return "secret_missing";
  if (!digestIsValid(secret)) return "secret_malformed";
  if (normal === probe || secret === env.RELAY_SECRET || secret === process.env.COHORT_KEY) return "secret_reused";
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ") || !digestIsValid(header.slice(7))) return "bearer_malformed";
  return authenticated(request, secret) ? null : "secret_mismatch";
}

const feedbackAvailability = (preview: boolean) => httpAction(async (_ctx, request) => {
  const refusal = feedbackRefusal(request, preview);
  if (refusal) return respond({ available: false, reason: refusal }, 401);
  const reason = restoreMode() ? "restore_mode" : !env.GITHUB_ISSUES_TOKEN?.trim() ? "github_token_missing"
    : preview && !feedbackPreviewOpen() ? "preview_closed" : undefined;
  return respond(reason ? { available: false, reason } : { available: true });
});

const feedbackSubmission = (preview: boolean) => httpAction(async (ctx, request) => {
  if (feedbackRefusal(request, preview)) return respond({ status: "unavailable" }, 401);
  if (restoreMode() || !env.GITHUB_ISSUES_TOKEN?.trim() || (preview && !feedbackPreviewOpen())) {
    return respond({ status: "unavailable" }, 503);
  }
  try {
    const body = await readBody(request, FEEDBACK_MAX_REQUEST);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        !Object.keys(body).every((key) => ["requestId", "bucket", "report"].includes(key))) {
      return respond({ status: "invalid" }, 400);
    }
    const { requestId, bucket, report: value } = body as Record<string, unknown>;
    const report = parseFeedback(value);
    if (typeof requestId !== "string" || !/^[a-f0-9]{32}$/.test(requestId) ||
        typeof bucket !== "string" || !/^[a-f0-9]{2}$/.test(bucket) || !report || (preview && !isPreviewFeedback(report))) {
      return respond({ status: "invalid" }, 400);
    }
    return respond(await ctx.runAction(internal.feedback.submit, { requestId, bucket, report, ...(preview && { preview: true }) }));
  } catch (error) {
    if (error instanceof ConvexError) return respond({ status: "invalid" }, 400);
    return respond({ status: "unconfirmed" }, 502);
  }
});

const http = httpRouter();
http.route({ pathPrefix: "/public-relay/", method: "POST", handler: relay });
http.route({ path: "/feedback/availability", method: "POST", handler: feedbackAvailability(false) });
http.route({ path: "/feedback/submit", method: "POST", handler: feedbackSubmission(false) });
http.route({ path: "/feedback/preview/availability", method: "POST", handler: feedbackAvailability(true) });
http.route({ path: "/feedback/preview/submit", method: "POST", handler: feedbackSubmission(true) });
export default http;
