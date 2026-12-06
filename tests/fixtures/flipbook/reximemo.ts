/**
 * A stand-in for the RexiMemo v1 API, for tests and local preview only.
 *
 * It answers the documented endpoints with small original fixtures: made-up
 * creators and simple generated animations. The response field names are the
 * ones Flipbook's adapter reads; RexiMemo's reference does not publish full
 * schemas, so these shapes are an assumption to check once real responses can
 * be observed (docs/FLIPBOOK.md). Nothing here is bundled into the shipped app.
 */
import { blankLayer, disc, encodePng, encodePpm, frameMark, line, rect, thumbnailPng, tone, type FixtureFrame } from "./ppm";

export const FIXTURE_ORIGIN = "https://reximemo.net";
export const FIXTURE_LOGIN_CODE = "RM-TEST-CODE-0001";
const FIXTURE_KEY = "rxm_fixture_key_000000000001";

export interface FixtureRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | null;
}

export interface FixtureResponse {
  status: number;
  headers: Record<string, string>;
  body: string | Uint8Array;
}

export interface FixtureOptions {
  /** RexiMemo v1 answers every read with 401 without a key. True matches that. */
  requireAuth?: boolean;
  /** Fail matching paths with a status (e.g. rate limiting a single endpoint). */
  failures?: { path: RegExp; status: number; retryAfter?: number; times?: number }[];
  /** Milliseconds to hold every response (slow connections). */
  delayMs?: number;
}

interface Note {
  public_id: string;
  title: string;
  description: string;
  creator: string;
  created_at: number;
  stars: number;
  views: number;
  downloads: number;
  comments_enabled: boolean;
  channel?: string;
  kind: number;
  frames: number;
  speed: number;
  sound: boolean;
}

const CREATORS = [
  { public_id: "u_pip", username: "PencilPip", display_name: "Pencil Pip", bio: "I draw small bouncy things.", picture: true },
  { public_id: "u_moss", username: "Mossy", display_name: "Mossy", bio: "Rainy-day doodles and long walks.", picture: false },
  { public_id: "u_kettle", username: "Kettle", display_name: "Kettle", bio: "", picture: true },
  { public_id: "u_lumen", username: "Lumen", display_name: "Lumen", bio: "Mostly squares. Sometimes circles.", picture: false },
  { public_id: "u_fig", username: "FigAndInk", display_name: "Fig & Ink", bio: "Stick figures with feelings.", picture: true },
] as const;

const CHANNELS = [
  { public_id: "c_bounce", title: "Bounce Club", description: "Anything that bounces, rolls or boings." },
  { public_id: "c_weather", title: "Weather Window", description: "Rain, wind and the occasional sunbeam." },
];

const TITLES = [
  "Ball on a spring", "Rainy Tuesday", "Pendulum", "Square dance", "Morning walk", "Big bounce", "Drizzle", "Tick tock",
  "Growing pains", "Wave hello", "Second bounce", "Puddle season", "Swing low", "Box step", "Stroll", "Boing",
  "Storm watch", "Grandfather clock", "Stretch", "Hop skip", "Rebound", "Showers", "Metronome", "Unfold", "Jog",
  "Last bounce", "Downpour", "Swing high", "Fold", "Run",
];

function notes(): Note[] {
  const day = Date.UTC(2026, 10, 1) / 1000;
  return TITLES.map((title, i) => ({
    public_id: `f_fixture${String(i).padStart(3, "0")}`,
    title,
    description: i % 3 === 0 ? `A little test animation number ${i + 1}. Drawn by a fixture, not a person.` : "",
    creator: CREATORS[i % CREATORS.length].public_id,
    created_at: day + i * 3600 * 7,
    stars: (i * 37) % 120,
    views: 40 + ((i * 113) % 900),
    downloads: (i * 7) % 40,
    comments_enabled: i !== 4,
    channel: i % 5 === 0 ? CHANNELS[0].public_id : i % 5 === 1 ? CHANNELS[1].public_id : undefined,
    kind: i % 5,
    frames: 12 + (i % 3) * 6,
    speed: i % 4 === 0 ? 4 : 6,
    sound: i % 2 === 0,
  }));
}

/** Simple original animations, one style per `kind`, each frame numbered in its corner. */
export function fixtureFrames(kind: number, count: number): FixtureFrame[] {
  return Array.from({ length: count }, (_, f) => {
    const layer1 = blankLayer();
    const layer2 = blankLayer();
    const t = f / count;
    frameMark(layer1, f);
    rect(layer1, 0, 176, 256, 2);
    switch (kind) {
      case 0: {
        const y = 40 + Math.round(Math.abs(Math.cos(t * Math.PI * 2)) * 120);
        disc(layer2, 128, Math.min(160, 200 - y), 16);
        break;
      }
      case 1:
        for (let d = 0; d < 14; d++) {
          const x = (d * 37 + f * 5) % 256, y = (d * 53 + f * 14) % 170;
          line(layer1, x, y, x - 3, y + 9, 2);
        }
        break;
      case 2: {
        const a = Math.sin(t * Math.PI * 2) * 0.9;
        const x = 128 + Math.round(Math.sin(a) * 90), y = 30 + Math.round(Math.cos(a) * 110);
        line(layer1, 128, 30, x, y, 2);
        disc(layer2, x, y, 12);
        break;
      }
      case 3: {
        const s = 20 + Math.round(Math.abs(Math.sin(t * Math.PI * 2)) * 60);
        rect(layer2, 128 - s, 96 - s, s * 2, s * 2);
        break;
      }
      default: {
        const x = 30 + Math.round(t * 190), swing = f % 2 ? 10 : -10;
        disc(layer1, x, 110, 9);
        line(layer1, x, 120, x, 148, 3);
        line(layer1, x, 148, x - swing, 174, 3);
        line(layer1, x, 148, x + swing, 174, 3);
        line(layer1, x, 128, x + swing, 142, 3);
        line(layer1, x, 128, x - swing, 142, 3);
      }
    }
    return { layer1, layer2 };
  });
}

function avatarPng(seed: number) {
  const w = 32, h = 32;
  const rgb = new Uint8Array(w * h * 3).fill(250);
  const hue = [[217, 87, 42], [63, 138, 78], [72, 106, 181], [216, 64, 76], [143, 123, 102]][seed % 5];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3;
    if ((x - 16) ** 2 + (y - 12) ** 2 < 49 || (y > 22 && Math.abs(x - 16) < 11)) rgb.set(hue, o);
  }
  return { width: w, height: h, rgb };
}

export function createReximemoFixture(options: FixtureOptions = {}) {
  const all = notes();
  const files = new Map<string, Uint8Array>();
  const thumbs = new Map<string, Uint8Array>();
  const state = {
    favorites: new Set<string>(),
    following: new Set<string>(),
    stars: new Map<string, number>(),
    comments: new Map<string, { public_id: string; text: string; author: string; created_at: number; type?: string }[]>(),
    requests: [] as { method: string; path: string; auth: boolean }[],
    loginCodesUsed: new Set<string>(),
  };
  all.forEach((note, i) => {
    const list = [];
    for (let c = 0; c < (i % 4 === 0 ? 7 : i % 3); c++) {
      list.push({
        public_id: `m_${note.public_id}_${c}`,
        author: CREATORS[(i + c + 1) % CREATORS.length].public_id,
        text: c === 2 ? "" : ["Love the timing!", "So smooth.", "", "The ending made me laugh.", "Again!", "More please.", "Nice lines."][c],
        type: c === 2 ? "memo" : "text",
        created_at: note.created_at + 600 * (c + 1),
      });
    }
    state.comments.set(note.public_id, list);
  });

  function file(note: Note) {
    let bytes = files.get(note.public_id);
    if (!bytes) {
      const frames = fixtureFrames(note.kind, note.frames);
      bytes = new Uint8Array(encodePpm({ frames, speed: note.speed, loop: true, bgm: note.sound ? tone(400, 330 + note.kind * 55) : undefined }));
      files.set(note.public_id, bytes);
      thumbs.set(note.public_id, thumbnailPng(frames[0]));
    }
    return bytes;
  }

  function thumbnail(note: Note) {
    file(note);
    return thumbs.get(note.public_id)!;
  }

  const creator = (id: string) => CREATORS.find((c) => c.public_id === id);
  const ref = (id: string) => {
    const c = creator(id)!;
    return { public_id: c.public_id, username: c.username, display_name: c.display_name };
  };
  const summary = (note: Note) => ({
    public_id: note.public_id,
    title: note.title,
    creator: ref(note.creator),
    created_at: note.created_at,
    stars: note.stars + (state.stars.get(note.public_id) ?? 0),
    views: note.views,
    comment_count: state.comments.get(note.public_id)?.length ?? 0,
  });

  function page<T>(items: T[], url: URL, key: string) {
    const pageNo = Math.max(1, Number(url.searchParams.get("page") ?? "1"));
    const per = Math.max(1, Math.min(50, Number(url.searchParams.get("per_page") ?? "24")));
    const slice = items.slice((pageNo - 1) * per, pageNo * per);
    return { ok: true, [key]: slice, page: pageNo, per_page: per, has_more: pageNo * per < items.length };
  }

  function sorted(sort: string | null, list = all) {
    const copy = [...list];
    if (sort === "popular" || sort === "top") copy.sort((a, b) => b.stars - a.stars);
    else if (sort === "hot") copy.sort((a, b) => b.views - a.views);
    else copy.sort((a, b) => b.created_at - a.created_at);
    return copy;
  }

  const json = (body: unknown, status = 200, extra: Record<string, string> = {}): FixtureResponse => ({
    status, headers: { "Content-Type": "application/json; charset=utf-8", ...extra }, body: JSON.stringify(body),
  });
  const error = (status: number, code: string, message: string, extra: Record<string, string> = {}) => json({ ok: false, error: code, message }, status, extra);
  const png = (bytes: Uint8Array): FixtureResponse => ({ status: 200, headers: { "Content-Type": "image/png" }, body: bytes });

  function respond(request: FixtureRequest): FixtureResponse {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/v1/, "") || "/";
    const auth = (request.headers.authorization ?? request.headers.Authorization) === `Bearer ${FIXTURE_KEY}`;
    state.requests.push({ method: request.method, path, auth });
    for (const failure of options.failures ?? []) {
      if (!failure.path.test(path) || failure.times === 0) continue;
      if (failure.times !== undefined) failure.times--;
      const extra: Record<string, string> = failure.retryAfter ? { "Retry-After": String(failure.retryAfter) } : {};
      return error(failure.status, failure.status === 429 ? "rate_limited" : "fixture_failure", "Fixture failure", extra);
    }
    const body = (() => {
      try {
        return request.body ? JSON.parse(request.body) as Record<string, unknown> : {};
      } catch {
        return null;
      }
    })();
    if (body === null) return error(400, "bad_request", "Invalid JSON.");

    if (request.method === "POST" && path === "/auth/login-code") {
      const code = String(body.code ?? "");
      if (code !== FIXTURE_LOGIN_CODE || state.loginCodesUsed.has(code)) return error(401, "invalid_login_code", "That code is invalid or used.");
      state.loginCodesUsed.add(code);
      return json({ ok: true, token_type: "Bearer", api_key: FIXTURE_KEY, expires_at: Math.floor(Date.now() / 1000) + 2_500_000, expires_in_seconds: 2_500_000 });
    }
    if (!auth && (options.requireAuth || request.method !== "GET" || path.startsWith("/me"))) {
      return error(401, "invalid_api_key", "Supply a current RexiMemo API key in the Authorization: Bearer header.");
    }

    let m: RegExpMatchArray | null;
    if (request.method === "GET") {
      if (path === "/me") return json({ ok: true, user: { ...ref("u_pip") }, star_balances: { yellow: 42 }, unread_notifications: 3 });
      if (path === "/flipnotes") return json(page(sorted(url.searchParams.get("sort")).map(summary), url, "flipnotes"));
      if (path === "/search") {
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        return json({
          ok: true,
          flipnotes: all.filter((n) => n.title.toLowerCase().includes(q)).map(summary),
          creators: CREATORS.filter((c) => c.display_name.toLowerCase().includes(q) || c.username.toLowerCase().includes(q)).map((c) => ref(c.public_id)),
          channels: CHANNELS.filter((c) => c.title.toLowerCase().includes(q)),
        });
      }
      if (path === "/channels") return json(page(CHANNELS.map((c) => ({ ...c, flipnote_count: all.filter((n) => n.channel === c.public_id).length })), url, "channels"));
      if ((m = path.match(/^\/channels\/([^/]+)$/))) {
        const channel = CHANNELS.find((c) => c.public_id === m![1]);
        return channel ? json({ ok: true, channel }) : error(404, "not_found", "No such channel.");
      }
      if ((m = path.match(/^\/channels\/([^/]+)\/flipnotes$/))) return json(page(sorted("new", all.filter((n) => n.channel === m![1])).map(summary), url, "flipnotes"));
      if ((m = path.match(/^\/flipnotes\/([^/]+)(\/.*)?$/))) {
        const note = all.find((n) => n.public_id === m![1]);
        if (!note) return error(404, "not_found", "No such Flipnote.");
        const rest = m[2] ?? "";
        if (rest === "") {
          return json({ ok: true, flipnote: {
            ...summary(note), description: note.description, downloads: note.downloads, comments_enabled: note.comments_enabled,
            channel: CHANNELS.find((c) => c.public_id === note.channel),
            viewer: { favorited: state.favorites.has(note.public_id) },
            ppm_url: `${FIXTURE_ORIGIN}/api/v1/flipnotes/${note.public_id}/file.ppm`,
          } });
        }
        if (rest === "/file.ppm") return { status: 200, headers: { "Content-Type": "application/octet-stream" }, body: file(note) };
        if (rest === "/thumbnail.png") return png(thumbnail(note));
        if (rest === "/comments") return json(page((state.comments.get(note.public_id) ?? []).map((c) => ({ ...c, author: ref(c.author) })), url, "comments"));
      }
      if ((m = path.match(/^\/comments\/([^/]+)\/thumbnail\.png$/))) {
        return png(thumbnailPng(fixtureFrames(3, 1)[0]));
      }
      if ((m = path.match(/^\/users\/([^/]+)(\/.*)?$/))) {
        const c = creator(m[1]);
        if (!c) return error(404, "not_found", "No such creator.");
        const rest = m[2] ?? "";
        const theirs = all.filter((n) => n.creator === c.public_id);
        if (rest === "") {
          return json({ ok: true, user: {
            ...ref(c.public_id), bio: c.bio, flipnote_count: theirs.length,
            follower_count: 10 + c.public_id.length + (state.following.has(c.public_id) ? 1 : 0), following_count: 4,
            viewer: { following: state.following.has(c.public_id) },
          } });
        }
        if (rest === "/flipnotes") return json(page(sorted("new", theirs).map(summary), url, "flipnotes"));
        if (rest === "/favorites") return json(page(all.filter((_, i) => i % 7 === c.public_id.length % 7).map(summary), url, "flipnotes"));
        if (rest === "/profile-picture.png") {
          if (!c.picture) return error(404, "not_found", "No picture.");
          const { width, height, rgb } = avatarPng(CREATORS.indexOf(c));
          return png(encodePng(width, height, rgb));
        }
      }
      return error(404, "not_found", "Unknown fixture path.");
    }

    if (request.method === "POST") {
      if ((m = path.match(/^\/flipnotes\/([^/]+)\/(favorite|stars|comments)$/))) {
        const note = all.find((n) => n.public_id === m![1]);
        if (!note) return error(404, "not_found", "No such Flipnote.");
        if (m[2] === "favorite") {
          if (body.enabled) state.favorites.add(note.public_id);
          else state.favorites.delete(note.public_id);
          return json({ ok: true, favorited: !!body.enabled });
        }
        if (m[2] === "stars") {
          if (body.color !== "yellow") return error(400, "bad_color", "Unknown star colour.");
          state.stars.set(note.public_id, (state.stars.get(note.public_id) ?? 0) + 1);
          return json({ ok: true });
        }
        if (!note.comments_enabled) return error(403, "comments_disabled", "Comments are off.");
        const text = String(body.text ?? "").trim();
        if (!text || text.length > 500) return error(400, "bad_comment", "Comments need 1–500 characters.");
        state.comments.get(note.public_id)!.unshift({ public_id: `m_new_${Date.now()}`, author: "u_pip", text, created_at: Math.floor(Date.now() / 1000) });
        return json({ ok: true });
      }
      if ((m = path.match(/^\/users\/([^/]+)\/follow$/))) {
        if (!creator(m[1])) return error(404, "not_found", "No such creator.");
        if (body.enabled) state.following.add(m[1]);
        else state.following.delete(m[1]);
        return json({ ok: true });
      }
    }
    return error(405, "method_not_allowed", "Fixture does not support this.");
  }

  return {
    state,
    respond,
    async handle(request: FixtureRequest): Promise<FixtureResponse> {
      if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      return respond(request);
    },
  };
}

/** Headers a CORS-enabled provider would send; the real API sends none today. */
export const FIXTURE_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "Retry-After",
};
