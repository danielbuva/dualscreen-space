import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PpmParser } from "flipnote.js/PpmParser";
import { FlipbookApp } from "../../../client/src/apps/flipbook/FlipbookApp";
import { FlipbookError, type Account, type Comment, type FlipnoteDetail, type FlipnoteSummary, type Page } from "../../../client/src/apps/flipbook/api/types";
import { FlipnotePage } from "../../../client/src/apps/flipbook/pages/flipnote";
import { CreatorPage } from "../../../client/src/apps/flipbook/pages/creator";
import { StudioPage } from "../../../client/src/apps/flipbook/pages/studio";
import { FlipnotePlayer } from "../../../client/src/apps/flipbook/player";
import { ScreenChange, type AppContext } from "../../../client/src/os/types";
import { encodePpm } from "../../fixtures/flipbook/ppm";
import { createFixtureSource, fixtureFrames, FIXTURE_SIGN_IN_CODE } from "../../fixtures/flipbook/source";
import { loadAccount, loadHelp, loadSearch, loadStudio, loadViewer } from "../../../client/src/apps/flipbook/pageLoaders";

beforeAll(async () => { await Promise.all([loadAccount(), loadHelp(), loadSearch(), loadStudio(), loadViewer()]); });

const motion = { reduced: true };
vi.mock("../../../client/src/os/System", () => ({
  system: { now: () => new Date(2026, 0, 1), awake: true, shuttingDownNow: false, hasApp: () => false, subscribe: () => () => {} },
}));
vi.mock("../../../client/src/apps/flipbook/controls", () => ({
  flipbookControls: () => ({ open: false, announce() {}, clearStatus() {}, remove() {}, render() {} }),
}));

function canvas() {
  const calls = { drawImage: vi.fn(), putImageData: vi.fn(), getImageData: vi.fn(), fillRect: vi.fn() };
  const target: Record<string | symbol, unknown> = { ...calls };
  const ctx = new Proxy(target, {
    get: (t, key) => key in t ? t[key] : key === "measureText" ? () => ({ width: 0 }) : () => undefined,
    set: (t, key, value) => { t[key] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, ...calls };
}

const note: FlipnoteSummary = {
  id: "f_fixture029", title: "Run", creator: { id: "u_fig", name: "Fig & Ink" }, stars: 15, comments: 0,
};
const detail: FlipnoteDetail = {
  ...note, description: "", favorited: false, commentsEnabled: true, webUrl: "https://reximemo.net/watch/f_fixture029",
};
const noComments: Page<Comment> = { items: [], page: 1, hasMore: false };

function open(source = createFixtureSource({ signedIn: true })) {
  vi.spyOn(source, "file").mockImplementation(() => new Promise(() => {}));
  vi.spyOn(source, "flipnote").mockImplementation(async (id) => ({ ...detail, id }));
  vi.spyOn(source, "comments").mockImplementation(async () => ({ ...noComments, items: [] }));
  const top = canvas(), bottom = canvas();
  const ctx = { screens: { top, bottom }, sound: vi.fn(), launch: vi.fn(), transition: vi.fn() };
  const app = new FlipbookApp(undefined, { source });
  app.start(ctx as unknown as AppContext);
  apps.push(app);
  return { app, source, top, bottom, sound: ctx.sound };
}

const apps: FlipbookApp[] = [];
const view = (app: FlipbookApp, id = note.id) => app.push(new FlipnotePage({ ...note, id }, { details: true }));
const labels = (app: FlipbookApp) => app.page!.controls().map((c) => c.label);

function control(app: FlipbookApp, id: string) {
  const result = app.page!.controls().find((c) => c.id === id);
  if (!result) throw new Error(`No ${id} on ${app.page!.title}`);
  return result;
}

function submit(app: FlipbookApp, text: string) {
  control(app, "write").run();
  app.page!.submitText!(text);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function settle(app?: FlipbookApp) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  app?.frame(0);
}

beforeEach(() => {
  motion.reduced = true;
  vi.stubGlobal("matchMedia", () => ({ matches: motion.reduced }));
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in this test"))));
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => canvas().ctx }) });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 64, height: 48, close() {} }));
  vi.stubGlobal("ImageData", class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
});
afterEach(() => {
  for (const app of apps.splice(0)) app.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Flipbook page requests", () => {
  it("starts Comments before details finish and shares the in-flight first page", async () => {
    const { app, source } = open();
    const details = deferred<FlipnoteDetail>(), comments = deferred<Page<Comment>>();
    vi.mocked(source.flipnote).mockReturnValue(details.promise);
    vi.mocked(source.comments).mockReturnValue(comments.promise);
    view(app);
    control(app, "talk").run();
    expect(source.comments).toHaveBeenCalledTimes(1);
    details.resolve({ ...detail });
    await settle();
    expect(source.comments).toHaveBeenCalledTimes(1);
    comments.resolve({ ...noComments, items: [{ id: "m_a", author: note.creator, text: "Hi!", memo: false }] });
    await settle(app);
    expect(labels(app)).toContain("Fig & Ink: Hi!");
    app.pop();
    expect(control(app, "talk").label).toBe("Latest comment, Fig & Ink: Hi!");
    control(app, "comments").run();
    await settle();
    expect(source.comments).toHaveBeenCalledTimes(1);
  });

  it("skips a disabled teaser and lets Comments retry a failed shared read", async () => {
    const { app, source } = open();
    vi.mocked(source.flipnote).mockResolvedValueOnce({ ...detail, commentsEnabled: false });
    view(app);
    await settle();
    expect(source.comments).not.toHaveBeenCalled();
    app.pop();

    vi.mocked(source.flipnote).mockRejectedValueOnce(new FlipbookError("server"));
    vi.mocked(source.comments).mockRejectedValueOnce(new FlipbookError("server"));
    view(app);
    await settle();
    expect(source.comments).toHaveBeenCalledTimes(1);
    control(app, "comments").run();
    await settle();
    expect(source.comments).toHaveBeenCalledTimes(1);
    control(app, "recover-retry").run();
    await settle();
    expect(source.comments).toHaveBeenCalledTimes(2);
    app.pop();
    control(app, "comments").run();
    await settle();
    expect(source.comments).toHaveBeenCalledTimes(2);
  });

  it("rolls back both overlapping posts and keeps their drafts without stacking editors", async () => {
    const { app, source } = open();
    const first = deferred<void>(), second = deferred<void>();
    vi.spyOn(source, "postComment").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const me = deferred<Account>();
    vi.spyOn(source, "account").mockReturnValue(me.promise);
    const avatar = vi.spyOn(source, "avatar");
    view(app);
    await settle();
    control(app, "comments").run();
    await settle();
    submit(app, "First draft");
    submit(app, "Second draft");
    await settle(app);
    expect(labels(app)).toEqual(expect.arrayContaining(["You: First draft", "You: Second draft"]));
    const comments = app.page;
    control(app, "comment-0").run();
    expect(app.page).toBe(comments);
    expect(avatar.mock.calls.some(([id]) => !id)).toBe(false);
    expect(source.account).toHaveBeenCalledTimes(1);

    first.reject(new FlipbookError("server"));
    await settle();
    const editor = app.page;
    expect(editor?.textField?.().value).toBe("First draft");
    second.reject(new FlipbookError("server"));
    await settle();
    expect(app.page).toBe(editor);
    app.pop();
    expect(app.page).toBe(comments);
    expect(labels(app)).not.toContain("You: First draft");
    expect(labels(app)).not.toContain("You: Second draft");
    app.pop();
    expect(control(app, "comments").label).toBe("Comments (0)");
  });

  it("keeps a failed comment as a draft after leaving and aborts the account read", async () => {
    const { app, source, sound } = open();
    const id = "f_fixture028";
    const request = deferred<void>();
    const post = vi.spyOn(source, "postComment").mockReturnValue(request.promise);
    const account = vi.spyOn(source, "account").mockImplementation(() => new Promise(() => {}));
    view(app, id);
    await settle();
    control(app, "comments").run();
    await settle();
    submit(app, "Keep these words");
    app.pop();
    const viewer = app.page;
    expect(post.mock.calls[0][2].aborted).toBe(false);
    expect(account.mock.calls[0][0].aborted).toBe(true);
    sound.mockClear();
    request.reject(new DOMException("Provider aborted", "AbortError"));
    await settle();
    expect(sound).not.toHaveBeenCalled();
    expect(app.page).toBe(viewer);
    expect(control(app, "comments").label).toBe("Comments (0)");
    control(app, "comments").run();
    await settle();
    control(app, "write").run();
    expect(app.page?.textField?.().value).toBe("Keep these words");
    app.stop();
    const reopened = open(source).app;
    view(reopened, id);
    await settle();
    control(reopened, "comments").run();
    await settle();
    control(reopened, "write").run();
    expect(reopened.page?.textField?.().value).toBe("Keep these words");
  });

  it.each(["before sign-out", "while signed out", "after signing in again"] as const)("drops a draft when the failure arrives %s", async (when) => {
    const { app, source } = open();
    const request = deferred<void>();
    vi.spyOn(source, "postComment").mockReturnValue(request.promise);
    view(app, "f_fixture027");
    await settle();
    control(app, "comments").run();
    await settle();
    submit(app, "Account A's draft");
    app.pop();
    if (when === "before sign-out") {
      request.reject(new FlipbookError("server"));
      await settle();
    }
    source.signOut();
    if (when === "while signed out") {
      request.reject(new FlipbookError("server"));
      await settle();
    }
    await source.signIn(FIXTURE_SIGN_IN_CODE, new AbortController().signal);
    if (when === "after signing in again") {
      request.reject(new FlipbookError("server"));
      await settle();
    }
    control(app, "comments").run();
    await settle();
    control(app, "write").run();
    expect(app.page?.textField?.().value).toBe("");
  });

  it("warms the decoder when the viewer requests the file", () => {
    const { app, source } = open();
    const warm = vi.spyOn(FlipnotePlayer, "warm");
    view(app);
    expect(source.file).toHaveBeenCalledOnce();
    expect(warm).toHaveBeenCalledOnce();
  });

  it("fills the optimistic author when the account arrives and updates the teaser on success", async () => {
    const { app, source } = open();
    const request = deferred<void>(), me = deferred<Account>();
    vi.spyOn(source, "postComment").mockReturnValue(request.promise);
    vi.spyOn(source, "account").mockReturnValue(me.promise);
    const avatar = vi.spyOn(source, "avatar");
    view(app);
    await settle();
    control(app, "comments").run();
    await settle();
    submit(app, "A new teaser");
    expect(control(app, "comment-0").label).toBe("You: A new teaser");
    me.resolve({ id: "u_pip", name: "Pencil Pip", stars: {} });
    await settle();
    expect(control(app, "comment-0").label).toBe("Pencil Pip: A new teaser");
    app.pop();
    request.resolve();
    await settle(app);
    expect(control(app, "talk").label).toBe("Latest comment, Pencil Pip: A new teaser");
    expect(avatar.mock.calls.some(([id]) => id === "u_pip")).toBe(false);
    expect(control(app, "comments").label).toBe("Comments (1)");
    control(app, "comments").run();
    await settle();
    expect(control(app, "comment-0").label).toBe("Pencil Pip: A new teaser");
    expect(source.comments).toHaveBeenCalledTimes(1);
  });

  it("settles stars, favourites and follows off-page and ignores a busy favourite", async () => {
    const { app, source, sound } = open();
    const star = deferred<void>(), favorite = deferred<void>(), follow = deferred<void>();
    const giveStar = vi.spyOn(source, "giveStar").mockReturnValue(star.promise);
    const setFavorite = vi.spyOn(source, "setFavorite").mockReturnValue(favorite.promise);
    const setFollow = vi.spyOn(source, "setFollow").mockReturnValue(follow.promise);
    view(app);
    await settle();
    const viewer = app.page!;
    control(app, "star").run();
    control(app, "favorite").run();
    control(app, "favorite").run();
    expect(setFavorite).toHaveBeenCalledTimes(1);
    expect(control(app, "favorite").current).toBe(true);
    control(app, "creator").run();
    await settle();
    const creator = app.page!;
    control(app, "follow").run();
    app.push(new StudioPage());
    await settle();
    app.stop();
    for (const signal of [giveStar.mock.calls[0][2], setFavorite.mock.calls[0][2], setFollow.mock.calls[0][2]]) {
      expect(signal.aborted).toBe(false);
    }
    sound.mockClear();
    star.reject(new FlipbookError("server"));
    favorite.reject(new FlipbookError("server"));
    follow.reject(new FlipbookError("server"));
    await settle();
    expect(sound).not.toHaveBeenCalled();
    expect(viewer.controls().find((c) => c.id === "star")?.label).toBe("Give a star (15)");
    expect(viewer.controls().find((c) => c.id === "favorite")?.current).toBe(false);
    expect(creator.controls().find((c) => c.id === "follow")?.label).toBe("Follow Fig & Ink");
  });

  it("caps a fast-failing hold at ten requests, clears cancels and rolls back against late detail", async () => {
    const { app, source } = open();
    const details = deferred<FlipnoteDetail>(), first = deferred<void>();
    vi.mocked(source.flipnote).mockReturnValue(details.promise);
    const giveStar = vi.spyOn(source, "giveStar").mockReturnValueOnce(first.promise).mockRejectedValue(new FlipbookError("server"));
    view(app);
    const star = control(app, "star");
    star.drag!(0, 0, "down");
    star.drag!(0, 0, "cancel");
    app.frame(0.5);
    expect(giveStar).not.toHaveBeenCalled();

    star.run();
    details.resolve({ ...detail, stars: 23 });
    await settle();
    expect(control(app, "star").label).toBe("Give a star (24)");
    first.reject(new FlipbookError("server"));
    await settle();
    expect(control(app, "star").label).toBe("Give a star (23)");

    star.drag!(0, 0, "down");
    for (let i = 0; i < 15; i++) {
      app.frame(0.16);
      await settle();
    }
    star.drag!(0, 0, "up");
    expect(giveStar).toHaveBeenCalledTimes(10);
    expect(control(app, "star").label).toBe("Give a star (23)");
  });
});

describe("Flipbook page paints", () => {
  it("disposes an old open that finishes after a retry and leaves the new load unpublished", async () => {
    const { app, source } = open();
    const pending = deferred<FlipnotePlayer>(), dispose = vi.fn();
    const bytes = new ArrayBuffer(1);
    vi.mocked(source.flipnote).mockRejectedValueOnce(new FlipbookError("expired"));
    vi.mocked(source.file).mockResolvedValueOnce(bytes);
    const playerOpen = vi.spyOn(FlipnotePlayer, "open").mockReturnValueOnce(pending.promise);
    view(app);
    await settle();
    expect(playerOpen).toHaveBeenCalledOnce();
    control(app, "creator").run();
    app.pop();
    expect(source.file).toHaveBeenCalledTimes(2);
    pending.resolve({ dispose } as unknown as FlipnotePlayer);
    await settle();
    expect(dispose).toHaveBeenCalledOnce();
    expect(control(app, "play").disabled).toBe(true);
  });

  it("paints before autoplay, blits repeated frames and repaints Play at the natural end", async () => {
    const { app, source, top } = open();
    vi.mocked(source.file).mockResolvedValueOnce(encodePpm({ frames: fixtureFrames(3, 2), speed: 6, loop: false }));
    let clock = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const decode = vi.spyOn(PpmParser.prototype, "getFramePixelsRgba");
    const play = vi.spyOn(FlipnotePlayer.prototype, "play");
    app.push(new FlipnotePage(note));
    await vi.waitFor(() => expect(control(app, "play").disabled).toBe(false));
    expect(play).not.toHaveBeenCalled();
    app.frame(0);
    expect(top.putImageData).toHaveBeenCalledOnce();
    expect(play).not.toHaveBeenCalled();
    app.invalidate(true, false);
    app.frame(0);
    expect(play).toHaveBeenCalledOnce();
    expect(top.putImageData).toHaveBeenCalledTimes(2);
    expect(decode).toHaveBeenCalledOnce();

    clock += 100;
    app.frame(0.1);
    expect(control(app, "play").label).toBe("Pause");
    expect(decode).toHaveBeenCalledTimes(2);
    clock += 100;
    expect(app.frame(0.1)).toBe(ScreenChange.Bottom);
    expect(control(app, "play").label).toBe("Play");
  });

  it("paints only the loading riffle steps and the two edges of a static toast", async () => {
    const { app } = open();
    view(app);
    await settle(app);
    await settle(app);
    let repaints = 0;
    for (let i = 0; i < 60; i++) if (Number(app.frame(1 / 60)) & ScreenChange.Top) repaints++;
    expect(repaints).toBeGreaterThanOrEqual(8);
    expect(repaints).toBeLessThanOrEqual(9);

    control(app, "favorite").run();
    await settle();
    expect(Number(app.frame(0)) & ScreenChange.Bottom).toBeTruthy();
    expect(app.page!.status?.()).toBe("Saved to your favourites.");
    for (let i = 0; i < 60; i++) expect(Number(app.frame(1 / 60)) & ScreenChange.Bottom).toBe(0);
    expect(Number(app.frame(1.6)) & ScreenChange.Bottom).toBeTruthy();
    expect(Number(app.frame(0)) & ScreenChange.Bottom).toBe(0);
  });

  it.each(["creator", "comments"] as const)("skips repeated loading poses on %s", async (page) => {
    const { app, source } = open();
    if (page === "creator") {
      vi.spyOn(source, "creatorShelf").mockImplementation(() => new Promise(() => {}));
      app.push(new CreatorPage(note.creator));
    } else {
      vi.mocked(source.comments).mockImplementation(() => new Promise(() => {}));
      view(app);
      control(app, "comments").run();
    }
    await settle(app);
    expect(app.frame(0.016)).toBe(ScreenChange.None);
    expect(Number(app.frame(0.104)) & ScreenChange.Bottom).toBeTruthy();
    expect(app.frame(0.016)).toBe(ScreenChange.None);
  });

  it("repaints the creator intro once when it ends", async () => {
    const { app, source } = open();
    vi.spyOn(source, "thumbnail").mockImplementation(() => new Promise(() => {}));
    app.push(new CreatorPage(note.creator));
    await settle(app);
    await settle(app);
    for (let i = 0; i < 60; i++) expect(Number(app.frame(0.016)) & ScreenChange.Top).toBe(0);
    expect(app.frame(0.05)).toBe(ScreenChange.Top);
    expect(app.frame(0.016)).toBe(ScreenChange.None);
  });
});

describe("Studio", () => {
  it("samples a remix in a scratch canvas and stops redrawing a pad with no trace", async () => {
    const { app, source, top } = open();
    const scratch = canvas();
    scratch.getImageData.mockReturnValue({ data: new Uint8ClampedArray(128 * 96 * 4).fill(255) });
    const getContext = vi.fn(() => scratch.ctx);
    vi.stubGlobal("document", { createElement: () => ({ getContext }) });
    const study = new StudioPage(note);
    app.push(study);
    const thumb = deferred<Blob>();
    vi.spyOn(source, "thumbnail").mockReturnValue(thumb.promise);
    study.drawTop(top.ctx);
    thumb.resolve(new Blob());
    await settle();
    study.drawTop(top.ctx);
    expect(scratch.getImageData).not.toHaveBeenCalled();

    motion.reduced = false;
    study.drawTop(top.ctx);
    expect(getContext).toHaveBeenCalledWith("2d", { willReadFrequently: true });
    expect(scratch.getImageData).toHaveBeenCalledWith(0, 0, 128, 96);
    expect(scratch.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 128, 96);
    expect(top.getImageData).not.toHaveBeenCalled();
    app.frame(0.125);
    expect(Number(app.frame(0.125)) & ScreenChange.Top).toBe(0);
  });

  it("repaints a stationary remix pencil once on each reduced-motion change", async () => {
    const { app, source, top } = open();
    const scratch = canvas();
    const data = new Uint8ClampedArray(128 * 96 * 4).fill(255);
    data.fill(0, 0, 3);
    scratch.getImageData.mockReturnValue({ data });
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => scratch.ctx }) });
    vi.spyOn(source, "thumbnail").mockResolvedValue(new Blob());
    app.push(new StudioPage(note));
    motion.reduced = false;
    app.frame(0);
    await settle(app);
    expect(scratch.getImageData).toHaveBeenCalledOnce();
    expect(app.frame(0)).toBe(ScreenChange.None);
    for (const reduced of [true, false]) {
      motion.reduced = reduced;
      top.fillRect.mockClear();
      expect(app.frame(0)).toBe(ScreenChange.Top);
      expect(top.fillRect.mock.calls.some(([x, y, w, h]) => x === 21 && y === 28 && w === 3 && h === 3)).toBe(!reduced);
      expect(app.frame(0)).toBe(ScreenChange.None);
    }
  });

  it("skips the repeated stroke pose and flips then restores a refused count and tile", async () => {
    const { app, bottom } = open();
    const vote = deferred<Response>();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ count: 3, interested: false })).mockReturnValueOnce(vote.promise);
    const focus = vi.spyOn(app, "focus");
    const studio = new StudioPage();
    app.push(studio);
    await settle(app);
    motion.reduced = false;
    app.frame(0.75);
    expect(Number(app.frame(0.125)) & ScreenChange.Top).toBe(0);
    expect(Number(app.frame(0.125)) & ScreenChange.Top).toBeTruthy();

    control(app, "interest").run();
    expect(studio.status()).toBe("4 people want to make Flipbooks. You're one of them.");
    bottom.drawImage.mockClear();
    app.frame(0.04);
    expect(bottom.drawImage.mock.calls).toHaveLength(2);
    expect(bottom.drawImage.mock.calls[0][6]).toBeLessThan(60);
    expect(bottom.drawImage.mock.calls[1][6]).toBeGreaterThan(60);

    motion.reduced = true;
    app.push(new CreatorPage(note.creator));
    focus.mockClear();
    vote.resolve(new Response(null, { status: 429 }));
    await settle();
    expect(focus).not.toHaveBeenCalled();
    app.pop();
    expect(control(app, "interest").disabled).toBe(false);
    expect(studio.status()).toBe("3 people want to make Flipbooks. Too many tries from this network today. Try again tomorrow.");
    bottom.drawImage.mockClear();
    app.frame(0);
    expect(bottom.drawImage.mock.calls).toHaveLength(1);
    expect(bottom.drawImage.mock.calls[0][6]).toBe(60);
  });
});
