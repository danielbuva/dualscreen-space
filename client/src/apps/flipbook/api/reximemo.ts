import {
  FlipbookError,
  offline,
  type Account,
  type BrowseOrder,
  type Channel,
  type ChannelRef,
  type Comment,
  type Creator,
  type CreatorRef,
  type CreatorShelf,
  type FailureKind,
  type FlipbookSource,
  type FlipnoteDetail,
  type FlipnoteSummary,
  type Page,
  type SearchResults,
} from "./types";
import { REXIMEMO_ORIGIN } from "./origin";
import { clearSession, readSession, validKey, writeSession, type StoredSession } from "./session";

/**
 * RexiMemo API v1 adapter (https://reximemo.net/api/docs).
 *
 * Every request goes from the browser straight to the provider. Nothing is
 * proxied, mirrored or cached beyond what the page is showing.
 *
 * The v1 reference documents endpoints and parameters but not full response
 * schemas, so `read*` below accept the field names the docs use and a few
 * common spellings. Each mapping is isolated here: once real responses can be
 * observed, only this file needs adjusting. See docs/FLIPBOOK.md.
 */

export { REXIMEMO_ORIGIN };
const PER_PAGE = 24;
/** Requests in flight at once. Thumbnails queue behind this. */
const CONCURRENCY = 4;
/** Fallback pause after a 429 without Retry-After. */
const RATE_PAUSE_S = 30;
const LOGIN_CODE = /^RM(?:-[A-Z0-9]{4}){3}$/;

type Json = Record<string, unknown>;
interface RequestOptions {
  method?: string;
  body?: unknown;
  /** False sends no credential, even when signed in. */
  auth?: boolean;
}

export interface RexiMemoOptions {
  origin?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export function normalizeLoginCode(input: string) {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = compact.startsWith("RM") ? compact.slice(2) : compact;
  if (body.length !== 12) return null;
  const code = `RM-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8)}`;
  return LOGIN_CODE.test(code) ? code : null;
}

// ---- tolerant readers -------------------------------------------------------

function obj(value: unknown): Json | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined;
}

function str(o: Json | undefined, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = o?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function num(o: Json | undefined, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = o?.[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  }
  return undefined;
}

function bool(o: Json | undefined, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = o?.[key];
    if (typeof value === "boolean") return value;
    if (value === 1 || value === 0) return value === 1;
  }
  return undefined;
}

/** Seconds or milliseconds since the epoch, or an ISO date. */
function time(o: Json | undefined, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = o?.[key];
    if (typeof value === "number" && value > 0) return value < 1e12 ? value * 1000 : value;
    if (typeof value === "string") {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function list(o: Json | undefined, ...keys: string[]): unknown[] {
  for (const key of keys) {
    const value = o?.[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

/** The object a single-resource response describes (wrapped or top-level). */
function resource(body: Json, ...keys: string[]): Json {
  for (const key of keys) {
    const inner = obj(body[key]);
    if (inner) return inner;
  }
  return body;
}

function readCreatorRef(value: unknown): CreatorRef | undefined {
  if (typeof value === "string" && value) return { id: value, name: value };
  const o = obj(value);
  const id = str(o, "public_id", "id", "username");
  if (!id) return undefined;
  return { id, name: str(o, "display_name", "name", "username", "nickname") ?? id };
}

function readSummary(value: unknown): FlipnoteSummary | undefined {
  const o = obj(value);
  const id = str(o, "public_id", "id");
  if (!o || !id) return undefined;
  const creator = readCreatorRef(o.creator ?? o.author ?? o.user) ?? {
    id: str(o, "creator_public_id", "author_public_id", "creator_id") ?? "",
    name: str(o, "creator_name", "author_name", "creator_username") ?? "Unknown creator",
  };
  return {
    id,
    title: str(o, "title", "name") ?? "",
    creator,
    createdAt: time(o, "created_at", "uploaded_at", "created", "timestamp"),
    stars: num(o, "stars", "star_count", "total_stars"),
    views: num(o, "views", "view_count"),
    comments: num(o, "comments", "comment_count"),
  };
}

function readChannelRef(value: unknown): ChannelRef | undefined {
  const o = obj(value);
  const id = str(o, "public_id", "id");
  return id ? { id, title: str(o, "title", "name") ?? id } : undefined;
}

function readChannel(value: unknown): Channel | undefined {
  const ref = readChannelRef(value);
  const o = obj(value);
  return ref && {
    ...ref,
    description: str(o, "description") ?? "",
    flipnotes: num(o, "flipnote_count", "flipnotes_count", "count"),
  };
}

function readComment(value: unknown): Comment | undefined {
  const o = obj(value);
  const id = str(o, "public_id", "id");
  if (!o || !id) return undefined;
  const text = str(o, "text", "body", "content") ?? "";
  const kind = str(o, "type", "kind");
  return {
    id,
    author: readCreatorRef(o.author ?? o.user ?? o.creator) ?? { id: "", name: str(o, "author_name") ?? "Unknown" },
    text,
    memo: kind === "memo" || bool(o, "is_memo", "memo") === true || (!text && !!str(o, "thumbnail_url", "ppm_url")),
    createdAt: time(o, "created_at", "posted_at", "timestamp"),
  };
}

function readPage<T>(body: Json, page: number, perPage: number, keys: string[], read: (value: unknown) => T | undefined): Page<T> {
  const items = list(body, ...keys, "items", "results", "data").map(read).filter((item): item is T => !!item);
  const pagination = obj(body.pagination) ?? obj(body.meta) ?? body;
  const explicit = bool(pagination, "has_more", "has_next", "more");
  const pages = num(pagination, "total_pages", "pages", "page_count");
  const total = num(pagination, "total", "total_count", "count");
  const hasMore = explicit ?? (pages !== undefined ? page < pages
    : total !== undefined ? page * perPage < total : items.length >= perPage);
  return { items, page, hasMore };
}

function readAccount(body: Json): Account {
  const o = resource(body, "user", "account", "me");
  const ref = readCreatorRef(o) ?? { id: "", name: "You" };
  const balances = obj(body.star_balances ?? body.star_balance ?? o.star_balances ?? o.stars) ?? {};
  const stars: Record<string, number> = {};
  for (const [color, amount] of Object.entries(balances)) if (typeof amount === "number") stars[color] = amount;
  return { ...ref, unread: num(body, "unread_notifications", "unread_count") ?? num(o, "unread_notifications"), stars };
}

// ---- transport --------------------------------------------------------------

function statusKind(status: number, signedIn: boolean): FailureKind {
  if (status === 401) return signedIn ? "expired" : "signin";
  if (status === 403) return "forbidden";
  if (status === 404 || status === 410) return "missing";
  if (status === 429) return "rate";
  if (status === 400 || status === 409 || status === 413 || status === 422) return "invalid";
  return "server";
}

export class RexiMemoSource implements FlipbookSource {
  readonly name = "RexiMemo";
  readonly capabilities = {
    favorite: true,
    star: true,
    comment: true,
    follow: true,
    // The v1 reference documents yellow. Other colours stay unused until it lists them.
    starColors: ["yellow"],
  } as const;
  readonly home: string;
  readonly signInHelpUrl: string;
  #origin: string;
  #api: string;
  #fetch: typeof fetch;
  #now: () => number;
  #session: StoredSession | null;
  #active = 0;
  #queue: (() => void)[] = [];
  #pausedUntil = 0;

  constructor(options: RexiMemoOptions = {}) {
    this.#origin = options.origin ?? REXIMEMO_ORIGIN;
    this.#api = `${this.#origin}/api/v1`;
    this.home = `${this.#origin}/`;
    this.signInHelpUrl = `${this.#origin}/settings/api`;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = options.now ?? Date.now;
    this.#session = readSession(this.#now());
  }

  get signedIn() {
    if (this.#session && this.#session.expiresAt <= this.#now()) this.signOut();
    return !!this.#session;
  }

  get accountName() {
    return this.#session?.name;
  }

  #slot(signal: AbortSignal) {
    if (this.#active < CONCURRENCY) {
      this.#active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener("abort", cancel);
        this.#active++;
        resolve();
      };
      const cancel = () => {
        this.#queue = this.#queue.filter((entry) => entry !== start);
        reject(signal.reason);
      };
      signal.addEventListener("abort", cancel, { once: true });
      this.#queue.push(start);
    });
  }

  #release() {
    this.#active--;
    this.#queue.shift()?.();
  }

  async #request(path: string, signal: AbortSignal, init: RequestOptions = {}): Promise<Response> {
    signal.throwIfAborted();
    const waitS = Math.ceil((this.#pausedUntil - this.#now()) / 1000);
    if (waitS > 0) throw new FlipbookError("rate", "paused", waitS);
    if (offline()) throw new FlipbookError("offline");
    const headers: Record<string, string> = { Accept: "application/json" };
    const auth = init.auth !== false && this.signedIn;
    if (auth) headers.Authorization = `Bearer ${this.#session!.key}`;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    await this.#slot(signal);
    let response: Response;
    try {
      response = await this.#fetch(`${this.#api}${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal,
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
      });
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new FlipbookError(offline() ? "offline" : "unreachable",
        error instanceof Error ? error.message : "network");
    } finally {
      this.#release();
    }
    if (response.ok) return response;
    const kind = statusKind(response.status, auth);
    let retryAfter: number | undefined;
    if (kind === "rate") {
      const header = Number(response.headers.get("Retry-After"));
      retryAfter = Number.isFinite(header) && header > 0 ? Math.min(header, 3600) : RATE_PAUSE_S;
      this.#pausedUntil = this.#now() + retryAfter * 1000;
    }
    if (kind === "expired") this.signOut();
    let message: string = kind;
    try {
      const body = obj(await response.json());
      message = str(body, "message", "error") ?? message;
    } catch { /* Not JSON. */ }
    throw new FlipbookError(kind, message, retryAfter);
  }

  async #json(path: string, signal: AbortSignal, init?: RequestOptions): Promise<Json> {
    const response = await this.#request(path, signal, init);
    try {
      const body = obj(await response.json());
      if (!body || body.ok === false) throw new Error("unexpected body");
      return body;
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new FlipbookError("server", error instanceof Error ? error.message : "unreadable");
    }
  }

  async #blob(path: string, signal: AbortSignal) {
    const response = await this.#request(path, signal);
    try {
      return await response.blob();
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new FlipbookError("unreachable", error instanceof Error ? error.message : "body");
    }
  }

  #pageQuery(page: number, extra: Record<string, string> = {}) {
    return "?" + new URLSearchParams({ page: String(page), per_page: String(PER_PAGE), ...extra });
  }

  #id(value: string) {
    return encodeURIComponent(value);
  }

  // ---- reads ----------------------------------------------------------------

  async browse(order: BrowseOrder, page: number, signal: AbortSignal) {
    const body = await this.#json(`/flipnotes${this.#pageQuery(page, { sort: order })}`, signal);
    return readPage(body, page, PER_PAGE, ["flipnotes"], readSummary);
  }

  async search(query: string, signal: AbortSignal): Promise<SearchResults> {
    const body = await this.#json(`/search?${new URLSearchParams({ q: query, limit: "30" })}`, signal);
    const results = obj(body.results) ?? body;
    const pick = <T>(keys: string[], read: (value: unknown) => T | undefined) =>
      list(results, ...keys).map(read).filter((item): item is T => !!item);
    return {
      flipnotes: pick(["flipnotes"], readSummary),
      creators: pick(["creators", "users"], readCreatorRef),
      channels: pick(["channels"], readChannelRef),
    };
  }

  async flipnote(id: string, signal: AbortSignal): Promise<FlipnoteDetail> {
    const body = await this.#json(`/flipnotes/${this.#id(id)}`, signal);
    const o = resource(body, "flipnote");
    const summary = readSummary(o) ?? readSummary({ ...o, public_id: id });
    if (!summary) throw new FlipbookError("server", "unreadable flipnote");
    const viewer = obj(o.viewer) ?? obj(body.viewer);
    return {
      ...summary,
      description: str(o, "description") ?? "",
      downloads: num(o, "downloads", "download_count"),
      favorited: bool(viewer, "favorited", "favorite", "is_favorite") ?? bool(o, "favorited", "is_favorite") ?? false,
      commentsEnabled: bool(o, "comments_enabled") ?? true,
      channel: readChannelRef(o.channel),
      webUrl: this.#webUrl(str(o, "url", "web_url", "page_url"), this.flipnoteUrl(summary.id)),
    };
  }

  async file(id: string, signal: AbortSignal) {
    // `download=1` would count as a download. Playing is a view, so it is omitted.
    const response = await this.#request(`/flipnotes/${this.#id(id)}/file.ppm`, signal);
    try {
      return await response.arrayBuffer();
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new FlipbookError("unreachable", error instanceof Error ? error.message : "body");
    }
  }

  thumbnail(id: string, signal: AbortSignal) {
    return this.#blob(`/flipnotes/${this.#id(id)}/thumbnail.png`, signal);
  }

  async comments(id: string, page: number, signal: AbortSignal) {
    const body = await this.#json(`/flipnotes/${this.#id(id)}/comments${this.#pageQuery(page)}`, signal);
    return readPage(body, page, PER_PAGE, ["comments"], readComment);
  }

  commentThumbnail(id: string, signal: AbortSignal) {
    return this.#blob(`/comments/${this.#id(id)}/thumbnail.png`, signal);
  }

  async creator(id: string, signal: AbortSignal): Promise<Creator> {
    const body = await this.#json(`/users/${this.#id(id)}`, signal);
    const o = resource(body, "user", "creator", "profile");
    const ref = readCreatorRef(o) ?? { id, name: id };
    const viewer = obj(o.viewer) ?? obj(body.viewer);
    const creator = { ...ref, id: ref.id || id };
    return {
      ...creator,
      bio: str(o, "bio", "description", "message") ?? "",
      flipnotes: num(o, "flipnote_count", "flipnotes_count", "flipnotes"),
      followers: num(o, "follower_count", "followers_count", "followers"),
      following: num(o, "following_count", "following"),
      followed: this.signedIn ? bool(viewer, "following", "follows", "is_following") ?? bool(o, "is_following") ?? false : undefined,
      webUrl: this.#webUrl(str(o, "url", "web_url", "profile_url"), this.#creatorPath(creator, str(o, "username"))),
    };
  }

  async creatorShelf(id: string, shelf: CreatorShelf, page: number, signal: AbortSignal) {
    const body = await this.#json(`/users/${this.#id(id)}/${shelf}${this.#pageQuery(page, shelf === "flipnotes" ? { sort: "new" } : {})}`, signal);
    return readPage(body, page, PER_PAGE, ["flipnotes", "favorites"], readSummary);
  }

  async avatar(id: string, signal: AbortSignal) {
    try {
      return await this.#blob(`/users/${this.#id(id)}/profile-picture.png`, signal);
    } catch (error) {
      if (error instanceof FlipbookError && error.kind === "missing") return null;
      throw error;
    }
  }

  async channels(page: number, signal: AbortSignal) {
    const body = await this.#json(`/channels${this.#pageQuery(page)}`, signal);
    return readPage(body, page, PER_PAGE, ["channels"], readChannel);
  }

  async channel(id: string, signal: AbortSignal) {
    const body = await this.#json(`/channels/${this.#id(id)}`, signal);
    const channel = readChannel(resource(body, "channel")) ?? readChannel({ ...resource(body, "channel"), public_id: id });
    if (!channel) throw new FlipbookError("server", "unreadable channel");
    return channel;
  }

  async channelFlipnotes(id: string, page: number, signal: AbortSignal) {
    const body = await this.#json(`/channels/${this.#id(id)}/flipnotes${this.#pageQuery(page, { sort: "new" })}`, signal);
    return readPage(body, page, PER_PAGE, ["flipnotes"], readSummary);
  }

  flipnoteUrl(id: string) {
    return new URL(`/watch/${this.#id(id)}`, this.#origin).href;
  }

  creatorUrl(creator: CreatorRef) {
    return this.#webUrl(undefined, this.#creatorPath(creator));
  }

  #creatorPath(creator: CreatorRef, username?: string) {
    // Profile pages use the username. A public ID alone opens the home page instead of a wrong profile.
    const name = username ?? (creator.name !== creator.id ? creator.name : undefined);
    return name && /^[^\s/?#]+$/.test(name) ? `/user/@${encodeURIComponent(name)}` : "/";
  }

  /** Only links on the provider's own origin are opened. */
  #webUrl(candidate: string | undefined, fallbackPath: string) {
    if (candidate) {
      const url = URL.parse(candidate, this.#origin);
      if (url && url.origin === this.#origin) return url.href;
    }
    return new URL(fallbackPath, this.#origin).href;
  }

  // ---- account --------------------------------------------------------------

  async signIn(input: string, signal: AbortSignal): Promise<Account> {
    const code = normalizeLoginCode(input);
    if (!code) throw new FlipbookError("invalid", "code format");
    const body = await this.#json("/auth/login-code", signal, { method: "POST", body: { code }, auth: false });
    const key = body.api_key;
    const expiresAt = time(body, "expires_at") ?? (num(body, "expires_in_seconds") ?? 0) * 1000 + this.#now();
    if (!validKey(key) || !(expiresAt > this.#now())) throw new FlipbookError("server", "unreadable credential");
    this.#session = { key, expiresAt };
    writeSession(this.#session);
    try {
      const account = await this.account(signal);
      this.#session = { ...this.#session, name: account.name };
      writeSession(this.#session);
      return account;
    } catch (error) {
      // The credential works even if the profile read fails; keep the sign-in.
      if (error instanceof FlipbookError && error.kind === "expired") throw error;
      return { id: "", name: "You", stars: {} };
    }
  }

  signOut() {
    this.#session = null;
    clearSession();
  }

  async account(signal: AbortSignal) {
    if (!this.signedIn) throw new FlipbookError("signin");
    return readAccount(await this.#json("/me", signal));
  }

  async setFavorite(id: string, enabled: boolean, signal: AbortSignal) {
    await this.#signedInPost(`/flipnotes/${this.#id(id)}/favorite`, { enabled }, signal);
  }

  async giveStar(id: string, color: string, signal: AbortSignal) {
    if (!this.capabilities.starColors.includes(color as "yellow")) throw new FlipbookError("invalid", "star colour");
    await this.#signedInPost(`/flipnotes/${this.#id(id)}/stars`, { color, amount: 1 }, signal);
  }

  async postComment(id: string, text: string, signal: AbortSignal) {
    const trimmed = text.trim();
    if (!trimmed) throw new FlipbookError("invalid", "empty");
    await this.#signedInPost(`/flipnotes/${this.#id(id)}/comments`, { text: trimmed }, signal);
  }

  async setFollow(creatorId: string, enabled: boolean, signal: AbortSignal) {
    await this.#signedInPost(`/users/${this.#id(creatorId)}/follow`, { enabled }, signal);
  }

  async #signedInPost(path: string, body: unknown, signal: AbortSignal) {
    if (!this.signedIn) throw new FlipbookError("signin");
    await this.#json(path, signal, { method: "POST", body });
  }
}
