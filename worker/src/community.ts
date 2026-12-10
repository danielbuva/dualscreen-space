import { DurableObject } from "cloudflare:workers";
import { COMMUNITY_API_PATH, COMMUNITY_USER_AGENT, REXIMEMO_KEY } from "../../shared/src/community";

/**
 * Flipbook's relay to RexiMemo's v1 API, used with RexiMemo's written permission
 * under the terms they set (docs/FLIPBOOK.md):
 *
 * - Only the read endpoints Flipbook shows, plus sign-in and a person's own
 *   favourite, star, comment and follow, are relayed. Everything else is 404.
 * - Public reads use DualScreen Space's key, a Worker secret. A person's own
 *   sign-in credential is used only for their own account and actions, comes
 *   in a header, and is never stored or logged.
 * - Nothing is cached or kept: every response is streamed through with
 *   `no-store`, and no path, query or body is logged.
 * - Each visitor is limited to about 30 requests a minute. All visitors share
 *   one gate that keeps the key under RexiMemo's limit and, after a 429,
 *   pauses every visitor for the Retry-After RexiMemo gives.
 */

export interface CommunityBindings {
  REXIMEMO_API_KEY?: string;
  /** Tests point this at a local fixture. Defaults to RexiMemo. */
  REXIMEMO_ORIGIN?: string;
  COMMUNITY_VISITOR_LIMIT?: RateLimit;
  COMMUNITY_GATE?: DurableObjectNamespace<CommunityGate>;
}

const REXIMEMO_ORIGIN = "https://reximemo.net";
const ID = "[A-Za-z0-9_-]{1,64}";
const PAGED = ["page", "per_page"];
const SORTED = [...PAGED, "sort"];

/**
 * `public`: the shared key, always. `viewer`: the person's own credential when
 * they send one (so the page can show their favourite or follow), else the
 * shared key. `user`: the person's own credential, required. `none`: no key.
 */
type Auth = "public" | "viewer" | "user" | "none";

const ROUTES: readonly { method: "GET" | "POST"; path: RegExp; auth: Auth; query?: readonly string[] }[] = [
  { method: "GET", path: /^\/flipnotes$/, auth: "public", query: SORTED },
  { method: "GET", path: new RegExp(`^/flipnotes/${ID}$`), auth: "viewer" },
  { method: "GET", path: new RegExp(`^/flipnotes/${ID}/comments$`), auth: "public", query: PAGED },
  { method: "GET", path: new RegExp(`^/flipnotes/${ID}/thumbnail\\.png$`), auth: "public" },
  // Played as a view: `download=1` (which counts a download) is never passed on.
  { method: "GET", path: new RegExp(`^/flipnotes/${ID}/file\\.ppm$`), auth: "public" },
  { method: "GET", path: new RegExp(`^/comments/${ID}/thumbnail\\.png$`), auth: "public" },
  { method: "GET", path: new RegExp(`^/users/${ID}$`), auth: "viewer" },
  { method: "GET", path: new RegExp(`^/users/${ID}/(?:flipnotes|favorites)$`), auth: "public", query: SORTED },
  { method: "GET", path: new RegExp(`^/users/${ID}/profile-picture\\.png$`), auth: "public" },
  { method: "GET", path: /^\/channels$/, auth: "public", query: PAGED },
  { method: "GET", path: new RegExp(`^/channels/${ID}$`), auth: "public" },
  { method: "GET", path: new RegExp(`^/channels/${ID}/flipnotes$`), auth: "public", query: SORTED },
  { method: "GET", path: /^\/search$/, auth: "public", query: ["q", "limit"] },
  { method: "GET", path: /^\/me$/, auth: "user" },
  { method: "POST", path: /^\/auth\/login-code$/, auth: "none" },
  { method: "POST", path: new RegExp(`^/flipnotes/${ID}/(?:favorite|stars|comments)$`), auth: "user" },
  { method: "POST", path: new RegExp(`^/users/${ID}/follow$`), auth: "user" },
];

const QUERY: Record<string, RegExp> = {
  page: /^[1-9]\d{0,3}$/,
  per_page: /^(?:[1-9]|[1-4]\d|50)$/,
  sort: /^(?:new|recent|top|popular|hot)$/,
  limit: /^(?:[1-9]|[1-4]\d|50)$/,
};
const MAX_BODY = 2048;
const UPSTREAM_TIMEOUT_MS = 20_000;
/** Pause after a 429 that gives no Retry-After. */
const DEFAULT_PAUSE_S = 30;
const RESPONSE_TYPES = /^(?:application\/json|image\/png|application\/octet-stream)\b/i;

function reply(body: { error: string }, status: number, retryAfter?: number) {
  const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (retryAfter) headers.set("Retry-After", String(retryAfter));
  return Response.json(body, { status, headers });
}

function retryAfterOf(response: Response) {
  const seconds = Number(response.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.ceil(seconds), 3600) : DEFAULT_PAUSE_S;
}

function bearer(request: Request) {
  const header = request.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  return REXIMEMO_KEY.test(token) ? token : undefined;
}

/** Only the parameters a route uses, each checked, in a fixed order. */
function cleanQuery(url: URL, allowed: readonly string[] = []) {
  const out = new URLSearchParams();
  for (const name of allowed) {
    const value = url.searchParams.get(name);
    if (value === null) continue;
    if (name === "q") {
      const q = value.trim();
      if (!q || q.length > 100) return null;
      out.set(name, q);
    } else if (QUERY[name].test(value)) out.set(name, value);
    else return null;
  }
  return out;
}

export async function routeCommunity(
  request: Request, url: URL, env: CommunityBindings, sameSite: (request: Request) => boolean,
) {
  const path = url.pathname.slice(COMMUNITY_API_PATH.length);
  const matches = ROUTES.filter((route) => route.path.test(path));
  if (!matches.length) return reply({ error: "not_found" }, 404);
  const route = matches.find((candidate) => candidate.method === request.method);
  if (!route) {
    const response = reply({ error: "method_not_allowed" }, 405);
    response.headers.set("Allow", matches.map(({ method }) => method).join(", "));
    return response;
  }
  // Only the site's own pages may use the relay. Browsers send Origin on every
  // POST and on cross-site GETs, and Sec-Fetch-Site on every fetch.
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if ((request.headers.has("Origin") || request.method === "POST") && !sameSite(request)) return reply({ error: "forbidden_origin" }, 403);
  if (fetchSite && fetchSite !== "same-origin") return reply({ error: "forbidden_origin" }, 403);

  const query = cleanQuery(url, route.query);
  if (!query) return reply({ error: "bad_request" }, 400);
  let body: string | undefined;
  if (request.method === "POST") {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? "")) return reply({ error: "bad_request" }, 415);
    const length = Number(request.headers.get("Content-Length") ?? "0");
    if (request.headers.has("Transfer-Encoding") || !(length > 0 && length <= MAX_BODY)) return reply({ error: "bad_request" }, 400);
    try {
      const parsed: unknown = JSON.parse(await request.text());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = JSON.stringify(parsed);
    } catch {
      return reply({ error: "bad_request" }, 400);
    }
  }

  const own = bearer(request);
  if (route.auth === "user" && !own) return reply({ error: "signin" }, 401);
  const shared = route.auth === "public" || (route.auth === "viewer" && !own);
  // A secret pasted with a stray space or line break still works.
  const key = shared ? env.REXIMEMO_API_KEY?.trim() : route.auth === "none" ? undefined : own;
  if (shared && !(key && REXIMEMO_KEY.test(key))) {
    // Says why in the Worker's logs, never what the key is.
    console.warn(`community relay unavailable: REXIMEMO_API_KEY is ${key ? "not a usable credential" : "not set on this Worker"}`);
    return reply({ error: "unavailable" }, 503);
  }
  if (!env.COMMUNITY_VISITOR_LIMIT || !env.COMMUNITY_GATE) {
    console.warn("community relay unavailable: COMMUNITY_VISITOR_LIMIT or COMMUNITY_GATE binding is missing");
    return reply({ error: "unavailable" }, 503);
  }

  // The edge supplies this header. A missing local value shares one bounded bucket.
  const visitor = request.headers.get("CF-Connecting-IP") ?? "no-edge-address";
  if (!(await env.COMMUNITY_VISITOR_LIMIT.limit({ key: `community:${visitor}` })).success) {
    return reply({ error: "rate_limited" }, 429, 20);
  }
  // The shared key's budget and pauses. A person's own credential has its own limits at RexiMemo.
  const gate = env.COMMUNITY_GATE.getByName("reximemo");
  const wait = shared ? await gate.acquire() : 0;
  if (wait > 0) return reply({ error: "rate_limited" }, 429, wait);

  const headers = new Headers({ Accept: request.method === "GET" && /\.(?:png|ppm)$/.test(path) ? "*/*" : "application/json", "User-Agent": COMMUNITY_USER_AGENT });
  if (key) headers.set("Authorization", `Bearer ${key}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const target = new URL(`/api/v1${path}`, env.REXIMEMO_ORIGIN ?? REXIMEMO_ORIGIN);
  target.search = query.toString();
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method, headers, body, redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), cf: { cacheTtl: 0, cacheEverything: false },
    });
  } catch {
    return reply({ error: "unreachable" }, 502);
  }
  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel();
    return reply({ error: "unreachable" }, 502);
  }
  const out = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
  const type = upstream.headers.get("Content-Type") ?? "";
  if (RESPONSE_TYPES.test(type)) out.set("Content-Type", type);
  else out.set("Content-Type", "application/octet-stream");
  if (upstream.status === 429) {
    const seconds = retryAfterOf(upstream);
    out.set("Retry-After", String(seconds));
    if (shared) await gate.pause(seconds);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

/**
 * One gate for DualScreen Space's key across every visitor and location. It
 * holds only times, in memory: when each request of the last minute went out
 * (at most 110, under RexiMemo's 120 in any minute), and the time until which
 * RexiMemo asked us to pause.
 */
export class CommunityGate extends DurableObject {
  /** Under RexiMemo's 120, in any 60 seconds. */
  static readonly PER_MINUTE = 110;
  /** When each request in the last minute was let through, oldest first. */
  #admitted: number[] = [];
  #pausedUntil = 0;

  /** 0 to go ahead, or seconds to wait. */
  acquire(): number {
    const now = Date.now();
    if (this.#pausedUntil > now) return Math.ceil((this.#pausedUntil - now) / 1000);
    // A rolling window: no 60 seconds, however they line up, admit more than PER_MINUTE.
    while (this.#admitted.length && this.#admitted[0] <= now - 60_000) this.#admitted.shift();
    if (this.#admitted.length >= CommunityGate.PER_MINUTE) return Math.max(1, Math.ceil((this.#admitted[0] + 60_000 - now) / 1000));
    this.#admitted.push(now);
    return 0;
  }

  pause(seconds: number) {
    this.#pausedUntil = Math.max(this.#pausedUntil, Date.now() + Math.min(Math.max(seconds, 1), 3600) * 1000);
  }
}
