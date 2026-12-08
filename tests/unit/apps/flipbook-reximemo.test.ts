import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FLIPBOOK_SESSION_KEY } from "../../../client/src/device/keys";
import { normalizeLoginCode, RexiMemoSource } from "../../../client/src/apps/flipbook/api/reximemo";
import { FlipbookError } from "../../../client/src/apps/flipbook/api/types";
import { COMMUNITY_API_PATH } from "../../../shared/src/community";
import { createReximemoFixture, FIXTURE_KEY, FIXTURE_LOGIN_CODE, type FixtureOptions } from "../../fixtures/flipbook/reximemo";

const SITE = "https://dualscreen.test";
const signal = () => new AbortController().signal;

function relay(options: FixtureOptions = {}) {
  const fixture = createReximemoFixture(options);
  const sent: { url: string; method: string; authorization: string | null; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), SITE);
    const headers = new Headers(init.headers);
    sent.push({ url: url.pathname + url.search, method: init.method ?? "GET", authorization: headers.get("Authorization"), init });
    init.signal?.throwIfAborted();
    const answer = await fixture.handle({
      method: init.method ?? "GET", url: url.href,
      headers: Object.fromEntries(headers), body: typeof init.body === "string" ? init.body : null,
    });
    return new Response(answer.body as BodyInit, { status: answer.status, headers: answer.headers });
  });
  return { fixture, fetch, sent };
}

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

test("browses through the same-origin relay with no credential, cookie or referrer", async () => {
  const { fetch, sent } = relay();
  const source = new RexiMemoSource({ fetch });
  const page = await source.browse("hot", 1, signal());
  expect(page.items).toHaveLength(24);
  expect(page.hasMore).toBe(true);
  expect(page.items[0]).toMatchObject({ id: expect.stringMatching(/^f_/), creator: { name: expect.any(String) } });
  expect(sent[0].url).toBe(`${COMMUNITY_API_PATH}/flipnotes?page=1&per_page=24&sort=hot`);
  expect(sent[0].authorization).toBeNull();
  expect(sent[0].init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store" });

  // Files play as views: no download count.
  await source.file(page.items[0].id, signal());
  expect(sent.at(-1)!.url).toBe(`${COMMUNITY_API_PATH}/flipnotes/${page.items[0].id}/file.ppm`);
  // Attribution links go to the original pages on RexiMemo.
  const detail = await source.flipnote(page.items[0].id, signal());
  expect(detail.webUrl).toBe(`https://reximemo.net/watch/${page.items[0].id}`);
  expect(source.creatorUrl(detail.creator)).toMatch(/^https:\/\/reximemo\.net\/user\/@/);
});

test("signs in with a one-time code and uses the person's credential only for their own account and actions", async () => {
  const { fixture, fetch, sent } = relay();
  const source = new RexiMemoSource({ fetch });
  await expect(source.signIn("not a code", signal())).rejects.toMatchObject({ kind: "invalid" });
  expect(sent).toHaveLength(0);

  const account = await source.signIn(FIXTURE_LOGIN_CODE.toLowerCase().replaceAll("-", ""), signal());
  expect(account.name).toBe("Pencil Pip");
  expect(source.signedIn).toBe(true);
  expect(sent[0]).toMatchObject({ url: `${COMMUNITY_API_PATH}/auth/login-code`, method: "POST", authorization: null });
  expect(JSON.parse(String(sent[0].init.body))).toEqual({ code: FIXTURE_LOGIN_CODE });
  expect(sent[1]).toMatchObject({ url: `${COMMUNITY_API_PATH}/me`, authorization: `Bearer ${FIXTURE_KEY}` });
  // Stored for the device, never in a URL.
  expect(JSON.parse(stored.get(FLIPBOOK_SESSION_KEY)!)).toMatchObject({ key: FIXTURE_KEY, name: "Pencil Pip" });
  expect(sent.every(({ url }) => !url.includes(FIXTURE_KEY))).toBe(true);

  const [first] = (await source.browse("new", 1, signal())).items;
  expect(sent.at(-1)!.authorization).toBeNull();
  await source.setFavorite(first.id, true, signal());
  expect(sent.at(-1)).toMatchObject({ method: "POST", authorization: `Bearer ${FIXTURE_KEY}` });
  expect(fixture.state.favorites.has(first.id)).toBe(true);
  // The Flipnote's page reads with their credential to show their own favourite.
  expect((await source.flipnote(first.id, signal())).favorited).toBe(true);
  expect(sent.at(-1)!.authorization).toBe(`Bearer ${FIXTURE_KEY}`);
  await source.giveStar(first.id, "yellow", signal());
  await source.postComment(first.id, "  So smooth.  ", signal());
  expect(JSON.parse(String(sent.at(-1)!.init.body))).toEqual({ text: "So smooth." });
  await source.setFollow(first.creator.id, true, signal());
  expect(fixture.state.following.has(first.creator.id)).toBe(true);

  source.signOut();
  expect(stored.has(FLIPBOOK_SESSION_KEY)).toBe(false);
  await expect(source.setFavorite(first.id, false, signal())).rejects.toMatchObject({ kind: "signin" });
});

test("a refused public read is the relay's problem, not a reason to sign in", async () => {
  const { fetch } = relay({ failures: [{ path: /^\/flipnotes$/, status: 401 }] });
  await expect(new RexiMemoSource({ fetch }).browse("new", 1, signal())).rejects.toMatchObject({ kind: "server" });
});

test("a relay without its key, or a RexiMemo that can't be reached, reads as unreachable", async () => {
  for (const status of [502, 503]) {
    const { fetch } = relay({ failures: [{ path: /^\/flipnotes$/, status }] });
    await expect(new RexiMemoSource({ fetch }).browse("new", 1, signal())).rejects.toMatchObject({ kind: "unreachable" });
  }
});

test("an expired sign-in is forgotten", async () => {
  const { fetch } = relay({ failures: [{ path: /^\/me$/, status: 401 }] });
  stored.set(FLIPBOOK_SESSION_KEY, JSON.stringify({ key: FIXTURE_KEY, expiresAt: Date.now() + 60_000 }));
  const source = new RexiMemoSource({ fetch });
  expect(source.signedIn).toBe(true);
  await expect(source.account(signal())).rejects.toMatchObject({ kind: "expired" });
  expect(source.signedIn).toBe(false);
  expect(stored.has(FLIPBOOK_SESSION_KEY)).toBe(false);
});

test("after a 429, waits out Retry-After, including requests already queued for a slot", async () => {
  let releaseBrowse!: () => void, releaseHeld!: () => void;
  const browseGate = new Promise<void>((resolve) => { releaseBrowse = resolve; });
  const heldGate = new Promise<void>((resolve) => { releaseHeld = resolve; });
  const { fetch: answer, sent } = relay({ failures: [{ path: /^\/flipnotes$/, status: 429, retryAfter: 9, times: 1 }] });
  let now = 1_000_000;
  // A browse and three thumbnails hold all four slots; a fifth request queues.
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    await (String(input).includes("/flipnotes?") ? browseGate : heldGate);
    return answer(input, init);
  });
  const source = new RexiMemoSource({ fetch, now: () => now });
  const limited = source.browse("new", 1, signal()).catch((error: unknown) => error);
  const held = Array.from({ length: 3 }, (_, i) => source.thumbnail(`f_held${i}`, signal()).catch((error: unknown) => error));
  const queued = source.thumbnail("f_queued", signal()).catch((error: unknown) => error);
  // The 429 frees its slot, and the queued request gets it.
  releaseBrowse();
  const error = await limited;
  releaseHeld();
  await Promise.all(held);
  expect(error).toBeInstanceOf(FlipbookError);
  expect(error).toMatchObject({ kind: "rate", retryAfter: 9 });
  // The queued request saw the pause when its turn came, and never went out.
  expect(await queued).toMatchObject({ kind: "rate" });
  expect(sent.some(({ url }) => url.includes("f_queued"))).toBe(false);
  await expect(source.channels(1, signal())).rejects.toMatchObject({ kind: "rate" });
  now += 9_000;
  await expect(source.channels(1, signal())).resolves.toMatchObject({ page: 1 });
});

test("a sign-in abandoned while its profile loads stays abandoned", async () => {
  const { fetch: answer } = relay();
  const controller = new AbortController();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/me")) {
      controller.abort();
      init?.signal?.throwIfAborted();
    }
    return answer(input, init);
  });
  const source = new RexiMemoSource({ fetch });
  await expect(source.signIn(FIXTURE_LOGIN_CODE, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
});

test("reads RexiMemo's login code format with or without hyphens", () => {
  expect(normalizeLoginCode("rm-abcd-efgh-jklm")).toBe("RM-ABCD-EFGH-JKLM");
  expect(normalizeLoginCode("ABCDEFGHJKLM")).toBe("RM-ABCD-EFGH-JKLM");
  expect(normalizeLoginCode("RM-ABCD")).toBeNull();
});

test("profile links use the creator's username, never their display name", async () => {
  const { fetch } = relay();
  const source = new RexiMemoSource({ fetch });
  const page = await source.browse("new", 1, signal());
  const pip = page.items.find((item) => item.creator.id === "u_pip")!.creator;
  // Display name "Pencil Pip" differs from username "PencilPip"; the link must not depend on the profile loading.
  expect(pip.name).toBe("Pencil Pip");
  expect(source.creatorUrl(pip)).toBe("https://reximemo.net/user/@PencilPip");
  // A name alone, with no username, opens the home page rather than guessing.
  expect(source.creatorUrl({ id: "u_x", name: "Kettle" })).toBe("https://reximemo.net/");
  // A profile URL off RexiMemo is never followed.
  expect(source.creatorUrl({ id: "u_x", name: "x", url: "https://example.com/u" })).toBe("https://reximemo.net/");
});
