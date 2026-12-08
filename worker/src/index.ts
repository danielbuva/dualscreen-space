import { validSessionCode } from "@dualscreen/shared";
import { DIAGNOSTIC_REPORT_PATH } from "../../shared/src/diagnosticReport";
import { networkBucket } from "../../server/src/ip";
import {
  createFeedbackRelay, FEEDBACK_PREPARE, FEEDBACK_SUBMIT, PREVIEW_FEEDBACK_PREPARE, PREVIEW_FEEDBACK_SUBMIT,
} from "../../shared/relay/feedback";
import { PrivateRoom, PRIVATE_ROOM_HEADER } from "./PrivateRoom";
import { serveMesh } from "./static";
import { HealthAlert, runScheduledHealth, type HealthEnvironment } from "./scheduledHealth";
import { receiveDiagnosticReport, type DiagnosticReportBindings } from "./diagnosticReports";
import { webAnalyticsDocument } from "./webAnalytics";
import { ANALYTICS_PATH } from "../../shared/src/webAnalytics";

import { PublicRooms } from "./PublicRooms";
import { STUDIO_INTEREST_NAME, STUDIO_NETWORK_HEADER, StudioInterest } from "./StudioInterest";
import { STUDIO_INTEREST_PATH, STUDIO_VOTER_HEADER } from "../../shared/src/studioInterest";
import { drainPublicAlerts, publicNetwork, type PublicBindings } from "./publicServices";
import { CommunityGate, routeCommunity, type CommunityBindings } from "./community";
import { COMMUNITY_API_PATH } from "../../shared/src/community";

export { CommunityGate, HealthAlert, PrivateRoom, PublicRooms, StudioInterest };

interface RelayEnvironment extends HealthEnvironment, DiagnosticReportBindings, PublicBindings, CommunityBindings {
  ASSETS: Fetcher;
  PRIVATE_ROOMS: DurableObjectNamespace<PrivateRoom>;
  RELAY_IP_LIMIT: RateLimit;
  RELAY_DEVICE_LIMIT: RateLimit;
  ALLOWED_ORIGINS?: string;
  RELAY_DIAGNOSTICS?: string;
  FEEDBACK_SUBMISSION?: string;
  FEEDBACK_PREVIEW_PROBE?: string;
  CONVEX_SITE_URL?: string;
  FEEDBACK_SECRET?: string;
  FEEDBACK_PREVIEW_SECRET?: string;
  FEEDBACK_PREVIEW_TRIGGER_SECRET?: string;
  PUBLIC_ROOMS?: DurableObjectNamespace<PublicRooms>;
  PUBLIC_IP_LIMIT?: RateLimit;
  STUDIO_INTEREST?: DurableObjectNamespace<StudioInterest>;
}

const DEVICE_ID = /^[a-f0-9]{32}$/;
const localHost = new Set(["localhost", "127.0.0.1", "[::1]"]);
const feedbackRelays = new WeakMap<RelayEnvironment, { regular: ReturnType<typeof createFeedbackRelay>; preview: ReturnType<typeof createFeedbackRelay> }>();

function feedbackRelaysFor(env: RelayEnvironment) {
  let relays = feedbackRelays.get(env);
  if (relays) return relays;
  const relaySecrets = [env.RELAY_SECRET, env.COHORT_KEY];
  relays = {
    regular: createFeedbackRelay({
      enabled: env.FEEDBACK_SUBMISSION === "true",
      siteUrl: env.CONVEX_SITE_URL,
      secret: env.FEEDBACK_SECRET,
      otherSecrets: [...relaySecrets, env.FEEDBACK_PREVIEW_SECRET, env.FEEDBACK_PREVIEW_TRIGGER_SECRET],
    }),
    preview: createFeedbackRelay({
      enabled: env.FEEDBACK_PREVIEW_PROBE === "true",
      siteUrl: env.CONVEX_SITE_URL,
      secret: env.FEEDBACK_PREVIEW_SECRET,
      previewTrigger: env.FEEDBACK_PREVIEW_TRIGGER_SECRET,
      otherSecrets: [...relaySecrets, env.FEEDBACK_SECRET],
      preview: true,
    }),
  };
  feedbackRelays.set(env, relays);
  return relays;
}

function json(data: unknown, status = 200, allow?: string) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (allow) headers.set("Allow", allow);
  return Response.json(data, { status, headers });
}

export function allowOrigin(request: Request, url: URL, env: Pick<RelayEnvironment, "RELAY_CANONICAL_ORIGIN" | "ALLOWED_ORIGINS">) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  if (env.RELAY_CANONICAL_ORIGIN) return origin === env.RELAY_CANONICAL_ORIGIN && url.origin === origin;
  return origin === url.origin || (env.ALLOWED_ORIGINS?.split(",").some((entry) => entry.trim() === origin) ?? false);
}

async function privateRelay(request: Request, url: URL, env: RelayEnvironment) {
  const diagnostic = url.pathname === "/__relay/diagnostics";
  if (diagnostic && (env.RELAY_DIAGNOSTICS !== "true" || !localHost.has(url.hostname))) {
    return json({ error: "not found" }, 404);
  }
  if (request.method !== "GET") return json({ error: "method not allowed" }, 405, "GET");
  if (!diagnostic) {
    if (!allowOrigin(request, url, env)) return json({ error: "forbidden origin" }, 403);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "websocket upgrade required" }, 426);
    }
  }
  const roomId = url.searchParams.get("room");
  const device = url.searchParams.get("device");
  if (!validSessionCode(roomId) || (device !== null && !DEVICE_ID.test(device))) {
    return json({ error: "invalid room request" }, 400);
  }
  if (!diagnostic) {
    // The edge supplies this header. A missing local value shares a bounded bucket.
    const ip = request.headers.get("CF-Connecting-IP") ?? "no-edge-address";
    const ipLimit = env.RELAY_IP_LIMIT.limit({ key: ip });
    const deviceLimit = device ? env.RELAY_DEVICE_LIMIT.limit({ key: device }) : undefined;
    const [network, browser] = await Promise.all([ipLimit, deviceLimit]);
    if (!network.success || browser?.success === false) return json({ error: "try again shortly" }, 429);
  }

  // Keep the invitation in a checked internal header. It is omitted from the
  // Durable Object request URL and never forms an application log field.
  const forwarded = new Headers(request.headers);
  forwarded.set(PRIVATE_ROOM_HEADER, roomId);
  forwarded.delete("X-DualScreen-Device");
  forwarded.delete("CF-Connecting-IP");
  url.search = "";
  const room = env.PRIVATE_ROOMS.get(env.PRIVATE_ROOMS.idFromName(roomId));
  return room.fetch(new Request(url, { headers: forwarded }));
}

/** Flipbook Studio interest: read the count, or add or withdraw this browser. */
async function studioInterest(request: Request, url: URL, env: RelayEnvironment) {
  if (!env.STUDIO_INTEREST) return json({ error: "not found" }, 404);
  if (request.method !== "GET" && request.method !== "POST") return json({ error: "method not allowed" }, 405, "GET, POST");
  if (!allowOrigin(request, url, env) && (request.method === "POST" || request.headers.has("Origin"))) {
    return json({ error: "forbidden origin" }, 403);
  }
  if (request.method === "POST") {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? "")) return json({ error: "bad_request" }, 415);
    const length = Number(request.headers.get("Content-Length") ?? "0");
    if (request.headers.has("Transfer-Encoding") || !(length > 0 && length <= 64)) return json({ error: "bad_request" }, 400);
  }
  const ip = request.headers.get("CF-Connecting-IP") ?? "no-edge-address";
  if (!(await env.RELAY_IP_LIMIT.limit({ key: `studio:${ip}` })).success) return json({ error: "rate_limited" }, 429);
  // Forward only what the counter needs: the method, the voter token, the body and a coarse network bucket.
  const headers = new Headers({ [STUDIO_NETWORK_HEADER]: publicNetwork(request) });
  const voter = request.headers.get(STUDIO_VOTER_HEADER);
  if (voter) headers.set(STUDIO_VOTER_HEADER, voter);
  if (request.method === "POST") headers.set("Content-Type", "application/json");
  const counter = env.STUDIO_INTEREST.getByName(STUDIO_INTEREST_NAME);
  return counter.fetch(new Request("https://studio-interest/", {
    method: request.method, headers, body: request.method === "POST" ? await request.text() : undefined,
  }));
}

const PUBLIC_METHODS = new Map([
  ["/api/public-rooms", "GET"],
  ["/api/public-rooms/delete", "POST"],
  ["/api/public-rooms/appeal", "POST"],
  ["/api/public-rooms/operator", "POST"],
  ["/ws/public", "GET"],
]);

async function routePublic(request: Request, url: URL, env: RelayEnvironment) {
  const path = url.pathname;
  const discovery = path === "/api/public-rooms";
  const socket = path === "/ws/public";
  const erasure = path === "/api/public-rooms/delete";
  const operator = path === "/api/public-rooms/operator";
  const active = env.DUALSCREEN_PUBLIC_RELAY === "true" && env.PUBLIC_ROOMS;
  if (socket && !active) return json({ error: "not found" }, 404);

  const method = PUBLIC_METHODS.get(path)!;
  if (request.method !== method) return json(erasure ? { outcome: "unconfirmed" } : { error: "method not allowed" }, 405, method);
  if (!discovery && (!operator || request.headers.has("Origin")) && !allowOrigin(request, url, env)) {
    return json(erasure ? { outcome: "unconfirmed" } : { error: "forbidden origin" }, 403);
  }
  if (socket && request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "websocket upgrade required" }, 426);
  const length = request.headers.get("Content-Length");
  if (erasure && (request.headers.has("Transfer-Encoding") || length !== null && length !== "0")) {
    return json({ outcome: "unconfirmed" }, 400);
  }
  if (discovery && !active) return json({ rooms: [] }, 404);
  if (erasure && (!env.PUBLIC_ROOMS || !env.DUALSCREEN_PUBLIC_CONVEX_SITE_URL)) return json({ outcome: "unconfirmed" }, 503);
  if (!env.PUBLIC_ROOMS || !active && !erasure && path !== "/api/public-rooms/appeal") return json({ error: "not found" }, 404);

  if (!operator && env.PUBLIC_IP_LIMIT) {
    const result = await env.PUBLIC_IP_LIMIT.limit({ key: publicNetwork(request) });
    if (!result.success) return json(erasure ? { outcome: "unconfirmed" } : { error: "rate_limited" }, 429);
  }
  url.search = "";
  return env.PUBLIC_ROOMS.getByName("public-v1").fetch(new Request(url, request));
}

export default {
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduledHealth(env));
    ctx.waitUntil(drainPublicAlerts(env).catch(() => console.error("Public moderation alert retry failed")));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === DIAGNOSTIC_REPORT_PATH) return receiveDiagnosticReport(request, url, env);
    if (url.pathname === ANALYTICS_PATH) return webAnalyticsDocument(request, env.ASSETS, env.RELAY_CANONICAL_ORIGIN);
    if (url.pathname === "/ws" || url.pathname === "/__relay/diagnostics") return privateRelay(request, url, env);
    if (url.pathname === "/health") return json({ ok: true, relay: "durable-object" });
    if (url.pathname.startsWith("/assets/console-")) return serveMesh(request, env.ASSETS);
    if (PUBLIC_METHODS.has(url.pathname)) return routePublic(request, url, env);
    if (url.pathname === STUDIO_INTEREST_PATH) return studioInterest(request, url, env);
    if (url.pathname.startsWith(`${COMMUNITY_API_PATH}/`)) return routeCommunity(request, url, env, (req) => allowOrigin(req, url, env));
    const previewFeedback = url.pathname === PREVIEW_FEEDBACK_PREPARE || url.pathname === PREVIEW_FEEDBACK_SUBMIT;
    if (previewFeedback || url.pathname === FEEDBACK_PREPARE || url.pathname === FEEDBACK_SUBMIT) {
      if (request.method !== "POST") return json({ status: "invalid" }, 405, "POST");
      if (!allowOrigin(request, url, env)) return json({ status: "invalid" }, 403);
      const relays = feedbackRelaysFor(env);
      const network = networkBucket(request.headers.get("CF-Connecting-IP") ?? "");
      return (previewFeedback ? relays.preview : relays.regular)(request, url.pathname.endsWith("/prepare"), network);
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404) return asset;
    const staticPath = /^\/(?:[._]|(?:assets|console-posters|cores|icons|legal|licenses|social)\/|(?:service-worker\.js|app\.webmanifest)$)/.test(url.pathname);
    if (!staticPath && (request.method === "GET" || request.method === "HEAD")) {
      // Invitation links can use a page path. Keep the browser's address while
      // serving the app, and never serve HTML for a missing versioned asset.
      return env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method, headers: request.headers }));
    }
    const headers = new Headers(asset.headers);
    headers.set("Cache-Control", "no-store");
    return new Response(asset.body, { status: 404, headers });
  },
} satisfies ExportedHandler<RelayEnvironment>;
