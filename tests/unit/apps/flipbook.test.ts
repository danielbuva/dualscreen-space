import { afterEach, describe, expect, it, vi } from "vitest";
import { PpmParser } from "flipnote.js/PpmParser";
import { normalizeLoginCode, RexiMemoSource } from "../../../client/src/apps/flipbook/api/reximemo";
import { FlipbookError } from "../../../client/src/apps/flipbook/api/types";
import { FLIPBOOK_SESSION_KEY } from "../../../client/src/device/keys";
import { encodePpm, fixtureFrames, PPM_W, tone } from "../../fixtures/flipbook/index";
import { createReximemoFixture, FIXTURE_LOGIN_CODE, type FixtureOptions } from "../../fixtures/flipbook/reximemo";

function useStorage() {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  });
  return values;
}

function source(options: FixtureOptions = {}, now = () => Date.now()) {
  const fixture = createReximemoFixture(options);
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const response = fixture.respond({ method: init.method ?? "GET", url: String(input), headers, body: init.body as string | undefined });
    return new Response(response.body as BodyInit, { status: response.status, headers: response.headers });
  });
  return { fixture, fetch, source: new RexiMemoSource({ fetch: fetch as typeof globalThis.fetch, now }) };
}

const signal = () => new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe("fixture animations", () => {
  it("decode in flipnote.js with the frame rate, loop flag, sound and pixels they were made with", () => {
    const frames = fixtureFrames(3, 12);
    const parser = new PpmParser(encodePpm({ frames, speed: 6, loop: true, bgm: tone(250) }));
    expect(parser.frameCount).toBe(12);
    expect(parser.framerate).toBe(12);
    expect(parser.meta.loop).toBe(true);
    expect(parser.hasAudioTrack(0)).toBe(true);
    const pcm = parser.getAudioMasterPcm(32_000);
    expect(pcm.length).toBeGreaterThan(32_000 * 0.2);
    expect(Math.max(...pcm.slice(0, 4000).map(Math.abs))).toBeGreaterThan(2000);
    for (const index of [0, 5, 11]) {
      const pixels = parser.getFramePixels(index);
      const ink = (x: number, y: number) => pixels[y * PPM_W + x];
      // The corner marks carry the frame number in binary, in layer 1's ink.
      for (let bit = 0; bit < 4; bit++) expect(ink(5 + bit * 6, 5) !== 0).toBe(Boolean(index >> bit & 1));
      expect(ink(128, 96)).not.toBe(0);
    }
  });
});

describe("RexiMemo adapter", () => {
  it("maps browse pages, flipnote details and paging", async () => {
    useStorage();
    const { source: api } = source();
    const first = await api.browse("new", 1, signal());
    expect(first.items).toHaveLength(24);
    expect(first.hasMore).toBe(true);
    expect(first.items[0]).toMatchObject({ id: "f_fixture029", title: "Run", creator: { id: "u_fig", name: "Fig & Ink" } });
    expect((await api.browse("new", 2, signal())).hasMore).toBe(false);
    const detail = await api.flipnote("f_fixture000", signal());
    expect(detail).toMatchObject({ favorited: false, commentsEnabled: true, webUrl: "https://reximemo.net/watch/f_fixture000", channel: { id: "c_bounce" } });
    expect(api.creatorUrl({ id: "u_moss", name: "Mossy" })).toBe("https://reximemo.net/user/@Mossy");
  });

  it("explains the provider's states as failures the screens know", async () => {
    useStorage();
    const { source: api } = source({ requireAuth: true });
    await expect(api.browse("new", 1, signal())).rejects.toMatchObject({ kind: "signin" });
    const unreachable = new RexiMemoSource({ fetch: (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch });
    await expect(unreachable.browse("hot", 1, signal())).rejects.toMatchObject({ kind: "unreachable" });
    const missing = source().source;
    await expect(missing.flipnote("f_nope", signal())).rejects.toMatchObject({ kind: "missing" });
  });

  it("backs off after a 429 for the time the provider asks", async () => {
    useStorage();
    let now = 1_000_000;
    const { source: api, fetch } = source({ failures: [{ path: /^\/flipnotes$/, status: 429, retryAfter: 20, times: 1 }] }, () => now);
    await expect(api.browse("new", 1, signal())).rejects.toMatchObject({ kind: "rate", retryAfter: 20 });
    const calls = fetch.mock.calls.length;
    await expect(api.browse("new", 1, signal())).rejects.toBeInstanceOf(FlipbookError);
    expect(fetch.mock.calls.length).toBe(calls);
    now += 21_000;
    await expect(api.browse("new", 1, signal())).resolves.toMatchObject({ page: 1 });
  });

  it("signs in once with a login code, keeps only the bearer in this browser, and signs out", async () => {
    const storage = useStorage();
    const { source: api, fixture } = source({ requireAuth: true });
    expect(normalizeLoginCode("rm test code 0001")).toBe(FIXTURE_LOGIN_CODE);
    expect(normalizeLoginCode("RM-ABC")).toBeNull();
    await expect(api.signIn("nonsense", signal())).rejects.toMatchObject({ kind: "invalid" });
    const account = await api.signIn("rm-test-code-0001", signal());
    expect(account).toMatchObject({ id: "u_pip", name: "Pencil Pip", stars: { yellow: 42 }, unread: 3 });
    expect(api.signedIn).toBe(true);
    const stored = JSON.parse(storage.get(FLIPBOOK_SESSION_KEY)!);
    expect(Object.keys(stored).sort()).toEqual(["expiresAt", "key", "name"]);
    expect(stored.key).toMatch(/^rxm_/);
    // A fresh adapter picks the session up; the code itself is never stored or reused.
    const again = new RexiMemoSource({ fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
      const response = fixture.respond({ method: init.method ?? "GET", url: String(input), headers, body: init.body as string | undefined });
      return new Response(response.body as BodyInit, { status: response.status, headers: response.headers });
    }) as typeof fetch });
    expect(again.signedIn).toBe(true);
    await expect(again.browse("popular", 1, signal())).resolves.toMatchObject({ page: 1 });
    // Login codes are single-use.
    await expect(again.signIn(FIXTURE_LOGIN_CODE, signal())).rejects.toMatchObject({ kind: "signin" });
    again.signOut();
    expect(storage.has(FLIPBOOK_SESSION_KEY)).toBe(false);
    // A key the provider no longer accepts reads as an expired session and is forgotten.
    storage.set(FLIPBOOK_SESSION_KEY, JSON.stringify({ ...stored, key: "rxm_revoked_key_0000000" }));
    const revoked = source({ requireAuth: true }).source;
    expect(revoked.signedIn).toBe(true);
    await expect(revoked.browse("new", 1, signal())).rejects.toMatchObject({ kind: "expired" });
    expect(revoked.signedIn).toBe(false);
    expect(storage.has(FLIPBOOK_SESSION_KEY)).toBe(false);
  });

  it("sends community actions only when signed in, with the documented bodies", async () => {
    useStorage();
    const { source: api, fixture } = source();
    await expect(api.giveStar("f_fixture001", "yellow", signal())).rejects.toMatchObject({ kind: "signin" });
    await api.signIn(FIXTURE_LOGIN_CODE, signal());
    await api.giveStar("f_fixture001", "yellow", signal());
    await expect(api.giveStar("f_fixture001", "green", signal())).rejects.toMatchObject({ kind: "invalid" });
    await api.setFavorite("f_fixture001", true, signal());
    await api.postComment("f_fixture001", "  Lovely  ", signal());
    await api.setFollow("u_moss", true, signal());
    expect(fixture.state.favorites.has("f_fixture001")).toBe(true);
    expect(fixture.state.stars.get("f_fixture001")).toBe(1);
    expect(fixture.state.comments.get("f_fixture001")?.[0].text).toBe("Lovely");
    expect(fixture.state.following.has("u_moss")).toBe(true);
    await expect(api.postComment("f_fixture004", "Hi", signal())).rejects.toMatchObject({ kind: "forbidden" });
  });

  it("never counts a play as a download and never sends credentials to other origins", async () => {
    useStorage();
    const { source: api, fetch } = source();
    await api.file("f_fixture002", signal());
    await api.thumbnail("f_fixture002", signal());
    for (const [url, init] of fetch.mock.calls) {
      expect(new URL(String(url)).origin).toBe("https://reximemo.net");
      expect(String(url)).not.toContain("download=1");
      expect((init as RequestInit).credentials).toBe("omit");
    }
  });
});
