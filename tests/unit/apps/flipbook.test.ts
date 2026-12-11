import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PpmParser } from "flipnote.js/PpmParser";
import { FlipbookApp } from "../../../client/src/apps/flipbook/FlipbookApp";
import type { Page } from "../../../client/src/apps/flipbook/host";
import { loadAccount, loadHelp, loadSearch, loadStudio, loadTextEntry, loadViewer } from "../../../client/src/apps/flipbook/pageLoaders";
import type { FlipbookSource } from "../../../client/src/apps/flipbook/api/types";
import { RexiMemoSource } from "../../../client/src/apps/flipbook/api/reximemo";
import { COMMUNITY_API_PATH } from "../../../shared/src/community";
import { createReximemoFixture } from "../../fixtures/flipbook/reximemo";
import { ScreenChange, type AppContext } from "../../../client/src/os/types";
import { encodePpm, PPM_W, tone } from "../../fixtures/flipbook/ppm";
import { createFixtureSource, FIXTURE_SIGN_IN_CODE, fixtureFrames, normalizeFixtureCode } from "../../fixtures/flipbook/source";

vi.mock("../../../client/src/os/System", () => ({
  system: { now: () => new Date(2026, 0, 1), awake: true, shuttingDownNow: false, hasApp: () => false, subscribe: () => () => {} },
}));
// Page transitions snapshot screens into DOM canvases; with reduced motion they are skipped.
vi.mock("../../../client/src/motion/tokens", async (load) => ({ ...await load<object>(), prefersReducedMotion: () => true }));
// The accessible mirror is DOM; these tests drive pages through the same controls it lists.
vi.mock("../../../client/src/apps/flipbook/controls", () => ({
  flipbookControls: () => ({ open: false, announce() {}, clearStatus() {}, remove() {}, render() {} }),
}));

/** A 2D context that accepts every call, so pages can draw in Node. */
function canvas() {
  const target: Record<string | symbol, unknown> = {};
  return new Proxy(target, {
    get: (t, key) => key in t ? t[key] : key === "measureText" ? () => ({ width: 0 }) : key === "getImageData"
      ? () => ({ data: new Uint8ClampedArray(4) }) : () => undefined,
    set: (t, key, value) => { t[key] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

function context() {
  return { screens: { top: { ctx: canvas() }, bottom: { ctx: canvas() } }, sound: vi.fn(), launch: vi.fn(), transition: vi.fn() };
}

function open(source: FlipbookSource) {
  const ctx = context();
  const app = new FlipbookApp(undefined, { source });
  app.start(ctx as unknown as AppContext);
  app.frame(0.016, 0);
  return { app, ctx };
}

const page = (app: FlipbookApp) => app.page as Page;
const ids = (app: FlipbookApp) => page(app).controls().map((control) => control.id);
const labels = (app: FlipbookApp) => page(app).controls().map((control) => control.label);
async function run(app: FlipbookApp, match: string | RegExp) {
  const control = page(app).controls().find((c) => typeof match === "string" ? c.id === match : match.test(c.label));
  if (!control) throw new Error(`No control ${match} on ${page(app).title}: ${labels(app).join(", ")}`);
  control.run();
  await settle(app);
}
async function settle(app: FlipbookApp) {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    app.frame(0.016, 0);
  }
}

beforeAll(async () => {
  await Promise.all([loadAccount(), loadHelp(), loadSearch(), loadStudio(), loadTextEntry(), loadViewer()]);
});

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this test"))));
  vi.stubGlobal("document", { createElement: () => ({ getContext: canvas }) });
  vi.stubGlobal("window", { open: vi.fn() });
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 64, height: 48, close() {} }));
  vi.stubGlobal("ImageData", class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
});
afterEach(() => vi.unstubAllGlobals());

describe("fixture animations", () => {
  it("decode in flipnote.js with the frame rate, loop flag, sound and pixels they were made with", () => {
    const parser = new PpmParser(encodePpm({ frames: fixtureFrames(3, 12), speed: 6, loop: true, bgm: tone(250) }));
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
      // The corner marks carry the frame number in binary.
      for (let bit = 0; bit < 4; bit++) expect(ink(5 + bit * 6, 5) !== 0).toBe(Boolean(index >> bit & 1));
      expect(ink(128, 96)).not.toBe(0);
    }
  });
});

describe("Flipbook on RexiMemo", () => {
  it("opens on browsing through the relay, says it's unofficial and only links out to RexiMemo", async () => {
    const fixture = createReximemoFixture();
    const relay = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const answer = await fixture.handle({
        method: init.method ?? "GET", url: new URL(String(input), "https://dualscreen.test").href,
        headers: Object.fromEntries(new Headers(init.headers)), body: typeof init.body === "string" ? init.body : null,
      });
      return new Response(answer.body as BodyInit, { status: answer.status, headers: answer.headers });
    });
    const { app } = open(new RexiMemoSource({ fetch: relay }));
    // The title page asks for nothing, and says plainly it's unofficial.
    expect(page(app).constructor.name).toBe("TitlePage");
    expect(ids(app)).toEqual(["close", "help", "account", "watch", "studio", "community"]);
    expect(page(app).status?.()).toMatch(/unofficial client\. DualScreen Space isn't affiliated with RexiMemo\.$/);
    expect(relay).not.toHaveBeenCalled();
    await run(app, "watch");
    await settle(app);
    expect(page(app).constructor.name).toBe("HomePage");
    // One list, then thumbnails for the six flipbooks on screen only.
    const urls = relay.mock.calls.map(([url]) => String(url));
    expect(urls[0]).toBe(`${COMMUNITY_API_PATH}/flipnotes?page=1&per_page=24&sort=new`);
    expect(urls.slice(1)).toHaveLength(6);
    expect(urls.slice(1).every((url) => /\/flipnotes\/f_fixture\d+\/thumbnail\.png$/.test(url))).toBe(true);
    expect(labels(app)).toContain("Run by Fig & Ink");

    app.openExternal("https://reximemo.net/watch/f_fixture000");
    app.openExternal("https://example.com/");
    app.openExternal("http://reximemo.net/");
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(window.open).toHaveBeenCalledWith("https://reximemo.net/watch/f_fixture000", "_blank", "noopener,noreferrer");
    // Nothing went anywhere but the relay.
    expect(fetch).not.toHaveBeenCalled();
    app.stop();
  });
});

describe("Studio", () => {
  it("opens from the home bar and back again", async () => {
    const { app } = open(createFixtureSource());
    await run(app, "watch");
    await settle(app);
    await run(app, "studio");
    expect(page(app).title).toBe("Studio");
    // Studio's count is the app's own Worker route, not the community.
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual(["/api/studio-interest"]);
    await run(app, "back");
    expect(page(app).constructor.name).toBe("HomePage");
    app.stop();
  });

  it("doesn't repaint Studio's touch screen every frame while a request is pending", async () => {
    // The big count is drawn through a scratch canvas.
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => canvas() }) });
    const pending = () => new Promise<Response>(() => {});
    vi.mocked(fetch).mockImplementation(pending);
    const { app } = open(createFixtureSource());
    await run(app, "watch");
    await settle(app);
    await run(app, "studio");
    // Before the first count, only the "Counting…" riffle moves: about every 120 ms.
    let repaints = 0;
    for (let frame = 0; frame < 60; frame++) if (app.frame(1 / 60, 0) & ScreenChange.Bottom) repaints++;
    expect(repaints).toBeGreaterThan(4);
    expect(repaints).toBeLessThan(12);

    vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ count: 3, interested: false }));
    await run(app, "back");
    await run(app, "studio");
    expect(labels(app)).toContain("I'd like to make Flipbooks!");
    // A vote counts on the spot: the number flips and a +1 rises, then a vote
    // still in flight draws nothing new.
    await run(app, "interest");
    for (let frame = 0; frame < 60; frame++) app.frame(1 / 60, 0);
    let waiting = 0;
    for (let frame = 0; frame < 60; frame++) if (app.frame(1 / 60, 0) & ScreenChange.Bottom) waiting++;
    expect(waiting).toBe(0);
    app.stop();
  });
});

describe("Flipbook with a provider (the in-memory test provider)", () => {
  it("browses, opens a flipbook, signs in when asked and joins in", async () => {
    const source = createFixtureSource();
    const { app } = open(source);
    expect(page(app).title).toBe("Flipbook");
    await run(app, "watch");
    await settle(app);
    expect(labels(app)).toContain("Run by Fig & Ink");
    await run(app, "tab-popular");
    expect(source.state.calls.filter((call) => call === "browse")).toHaveLength(2);
    await run(app, "tab-new");

    await run(app, /^Run by Fig & Ink$/);
    expect(page(app).title).toBe("Run by Fig & Ink");
    expect(source.state.calls).toEqual(expect.arrayContaining(["flipnote", "file"]));
    expect(labels(app)).toEqual(expect.arrayContaining([expect.stringMatching(/^Frame \d+ of 24$/), "Pause"]));

    // Community actions ask for sign-in, then go through with a code.
    await run(app, /^Give a star/);
    expect(page(app).title).toBe("Sign in");
    await run(app, "code");
    page(app).submitText!(FIXTURE_SIGN_IN_CODE.toLowerCase());
    await settle(app);
    expect(source.signedIn).toBe(true);
    expect(page(app).title).toBe("Run by Fig & Ink");

    await run(app, /^Give a star/);
    expect(source.state.stars.get("f_fixture029")).toBe(1);
    await run(app, "favorite");
    expect(source.state.favorites.has("f_fixture029")).toBe(true);
    await run(app, "comments");
    await run(app, "write");
    page(app).submitText!("Lovely walk cycle");
    await settle(app);
    expect(labels(app)).toContain("Pencil Pip: Lovely walk cycle");
    await run(app, "back");
    await run(app, "creator");
    await run(app, "follow");
    expect(source.state.following.has("u_fig")).toBe(true);
    app.stop();
  });

  it("searches once for all three tabs and explains sign-in walls and rate limits", async () => {
    const source = createFixtureSource({ requireAuth: true, failures: [{ method: "browse", kind: "rate", retryAfter: 20, times: 1 }] });
    const { app } = open(source);
    await run(app, "watch");
    await settle(app);
    expect(page(app).status?.()).toBe("Taking a short break. Fixture shelf asked Flipbook to slow down. Try again in 20 s.");
    await run(app, "recover-retry");
    expect(page(app).status?.()).toMatch(/^Sign in to continue\. /);
    expect(ids(app)).toContain("recover-signin");

    source.state.signedIn = true;
    await run(app, "search");
    page(app).submitText!("bounce");
    await settle(app);
    expect(page(app).status?.()).toMatch(/results$/);
    await run(app, "tab-channels");
    expect(labels(app)).toContain("Bounce Club");
    expect(source.state.calls.filter((call) => call === "search")).toHaveLength(1);
    app.stop();
  });

  it("doesn't start playback when the animation finishes loading behind another page", async () => {
    const source = createFixtureSource({ delayMs: 20 });
    const { app } = open(source);
    await run(app, "watch");
    await new Promise((resolve) => setTimeout(resolve, 60));
    await settle(app);
    await run(app, /^Run by Fig & Ink$/);
    // Open the creator before the file arrives, then let it arrive.
    await run(app, "creator");
    expect(page(app).title).toBe("Fig & Ink's profile");
    await new Promise((resolve) => setTimeout(resolve, 80));
    await settle(app);
    app.button("B", true);
    await settle(app);
    expect(page(app).title).toBe("Run by Fig & Ink");
    expect(labels(app)).toEqual(expect.arrayContaining(["Play", "Frame 1 of 24"]));
    app.stop();
  });

  it("checks sign-in code format before asking the provider", () => {
    expect(normalizeFixtureCode("fx test 0001")).toBe(FIXTURE_SIGN_IN_CODE);
    expect(normalizeFixtureCode("FX-1")).toBeNull();
  });
});
