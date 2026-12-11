import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { RexiMemoSource } from "../../../client/src/apps/flipbook/api/reximemo";
import { FLIPBOOK_SESSION_KEY } from "../../../client/src/device/keys";
import { FIXTURE_KEY, FIXTURE_LOGIN_CODE } from "../../fixtures/flipbook/reximemo";
import { FlipbookError } from "../../../client/src/apps/flipbook/api/types";
import { Collection } from "../../../client/src/apps/flipbook/collection";
import { flipbookControls } from "../../../client/src/apps/flipbook/controls";
import { FlipbookApp } from "../../../client/src/apps/flipbook/FlipbookApp";
import type { Host, Page } from "../../../client/src/apps/flipbook/host";
import { ImageShelf } from "../../../client/src/apps/flipbook/images";
import { TextEntryPage } from "../../../client/src/apps/flipbook/pages/textEntry";
import { ScreenChange, type AppContext } from "../../../client/src/os/types";
import { rrectFill } from "../../../client/src/os/ui/draw";
import { createFixtureSource } from "../../fixtures/flipbook/source";
import { loadAccount, loadHelp, loadSearch, loadStudio, loadViewer, pageLoader } from "../../../client/src/apps/flipbook/pageLoaders";

beforeAll(async () => { await Promise.all([loadAccount(), loadHelp(), loadSearch(), loadStudio(), loadViewer()]); });

const os = vi.hoisted(() => ({ leavingApp: undefined as { id: string } | undefined }));
vi.mock("../../../client/src/os/System", () => ({
  system: { get leavingApp() { return os.leavingApp; }, now: () => new Date(2026, 0, 1), awake: true, shuttingDownNow: false, subscribe: () => () => {} },
}));
vi.mock("../../../client/src/motion/tokens", async (load) => ({
  ...await load<object>(), prefersReducedMotion: () => reducedMotion,
}));

class Element {
  children: Element[] = [];
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  textContent = "";
  value = "";
  disabled = false;
  open = false;
  constructor(readonly tag: string) {}
  append(...nodes: Element[]) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; }
  remove() {}
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  addEventListener() {}
  contains(node: unknown): boolean { return node === this || this.children.some((child) => child.contains(node)); }
  all(tag: string): Element[] {
    return [...(this.tag === tag ? [this] : []), ...this.children.flatMap((child) => child.all(tag))];
  }
}

function canvas() {
  const target = { canvas: {}, drawImage: vi.fn(), translate: vi.fn() };
  const ctx = new Proxy(target, {
    get: (t, key) => Reflect.get(t, key) ?? (() => undefined),
  }) as unknown as CanvasRenderingContext2D;
  return { ...target, ctx };
}

let body: Element;
let buffers: ReturnType<typeof canvas>[];
let now: number;
let reducedMotion: boolean;
beforeEach(() => {
  body = new Element("body");
  buffers = [];
  now = 0;
  os.leavingApp = undefined;
  reducedMotion = true;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("document", {
    body, activeElement: undefined,
    createElement: (tag: string) => {
      if (tag !== "canvas") return new Element(tag);
      const buffer = canvas();
      buffers.push(buffer);
      return { getContext: () => buffer.ctx };
    },
  });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 64, height: 48, close() {} }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(source = createFixtureSource()) {
  const screens = { top: canvas(), bottom: canvas() };
  const app = new FlipbookApp(undefined, { source });
  app.start({ screens, sound: vi.fn() } as unknown as AppContext);
  app.frame(0);
  return { app, screens };
}

function run(app: FlipbookApp, id: string) {
  const control = app.page!.controls().find((control) => control.id === id);
  if (!control) throw new Error(`No control ${id}`);
  control.run();
}

function frame(app: FlipbookApp, ms = 0) {
  now += ms;
  return app.frame(ms / 1000);
}

async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

it("keeps a newer login when an earlier request returns 401", async () => {
  const replacement = "new_fixture_credential";
  let saved = JSON.stringify({ key: FIXTURE_KEY, expiresAt: Date.now() + 60_000 });
  vi.stubGlobal("localStorage", {
    getItem: () => saved,
    setItem: (_key: string, value: string) => { saved = value; },
    removeItem: vi.fn(),
  });
  const old = pending<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(Response.json({ api_key: replacement, expires_in_seconds: 60 }))
    .mockResolvedValueOnce(Response.json({ user: { id: "u_new", username: "new" } }));
  const source = new RexiMemoSource({ fetch });
  const signal = new AbortController().signal;
  const request = source.account(signal);
  await flush();
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get("Authorization")).toBe(`Bearer ${FIXTURE_KEY}`);
  await source.signIn(FIXTURE_LOGIN_CODE, signal);
  old.resolve(new Response(null, { status: 401 }));
  await expect(request).rejects.toMatchObject({ kind: "expired" });
  expect(source.signedIn).toBe(true);
  expect(localStorage.removeItem).not.toHaveBeenCalledWith(FLIPBOOK_SESSION_KEY);
  expect(JSON.parse(saved).key).toBe(replacement);
});

function lazyPage(app: FlipbookApp) {
  const request = pending<object>();
  const load = pageLoader(() => request.promise);
  const make = vi.fn(() => ({ ...page, title: "Loaded" }));
  const page: Page = {
    title: "Shelf", defaultFocus: "lazy",
    enter() {}, leave() {}, drawBottom() {}, drawTop: vi.fn(),
    button: (b, down) => down && (b === "L" || b === "R"),
    controls: () => [
      { id: "lazy", label: "Open", rect: { x: 0, y: 0, w: 48, h: 20 }, run: () => app.pushLazy(load, make) },
      { id: "other", label: "Another action", rect: { x: 48, y: 0, w: 48, h: 20 }, run() {} },
    ],
  };
  app.push(page);
  frame(app);
  app.button("A", true);
  return { page, request, load, make };
}

it.each(["control", "L", "R", "system", "focus"] as const)("settles a lazy open after %s input", async (action) => {
  const { app } = open();
  const { page, request, load, make } = lazyPage(app);
  app.button("A", true);
  if (action === "control") {
    app.touch({ phase: "down", x: 50, y: 2 });
    app.touch({ phase: "up", x: 50, y: 2 });
  } else if (action === "system") os.leavingApp = { id: "flipbook" };
  else app.button(action === "focus" ? "RIGHT" : action, true);
  request.resolve({});
  await load();
  expect(make).toHaveBeenCalledTimes(action === "focus" ? 1 : 0);
  expect(app.page?.title).toBe(action === "focus" ? "Loaded" : page.title);
  app.stop();
});

it("doesn't open a pending page between a press on another control and its release", async () => {
  const { app } = open();
  const { page, request, load, make } = lazyPage(app);
  app.button("A", true);
  app.touch({ phase: "down", x: 50, y: 2 });
  request.resolve({});
  await load();
  expect(make).not.toHaveBeenCalled();
  expect(app.page?.title).toBe(page.title);
  app.stop();
});

it.each(["settle", "cancel", "fail", "closed"] as const)("keeps one Opening status until %s", async (action) => {
  vi.useFakeTimers();
  try {
    const { app } = open();
    const details = body.children[0];
    details.open = true;
    const { request, load } = lazyPage(app);
    const messages = () => details.all("p").map((p) => p.textContent);
    vi.advanceTimersByTime(150);
    frame(app);
    await flush();
    expect(messages().filter((message) => message === "Opening…")).toHaveLength(1);
    expect(frame(app, 1600)).toBe(ScreenChange.None);
    expect(messages()).toContain("Opening…");

    if (action === "cancel") app.button("R", true);
    if (action === "closed") details.open = false;
    if (action === "fail") request.reject(new Error("offline"));
    else request.resolve({});
    await load().catch(() => {});
    await flush();
    expect(messages()).not.toContain("Opening…");
    if (action === "fail") {
      expect(messages()).toContain("Couldn't open that. Check your connection.");
      frame(app, 1500);
      await flush();
      expect(messages()).not.toContain("Couldn't open that. Check your connection.");
    }
    app.stop();
  } finally {
    vi.useRealTimers();
  }
});

it.each(["opening", "ordinary"] as const)("draws a clean outgoing top with a painted %s notice", async (kind) => {
  vi.useFakeTimers();
  try {
    const { app, screens } = open();
    const { page, request, load } = lazyPage(app);
    if (kind === "opening") vi.advanceTimersByTime(150);
    else app.notice("Saved");
    frame(app);
    const draws = vi.mocked(page.drawTop).mock.calls.length;
    const [clean] = buffers;
    reducedMotion = false;
    request.resolve({});
    await load();
    expect(clean).toBeDefined();
    expect(clean.drawImage).toHaveBeenCalledWith(screens.top.canvas, 0, 0);
    expect(buffers[1].drawImage.mock.calls[0][0]).toBe(clean.canvas);
    expect(page.drawTop).toHaveBeenCalledTimes(draws);
    app.stop();
  } finally {
    vi.useRealTimers();
  }
});

it("draws notices on show and expiry, settles focus before top, and sends drag cancellation", () => {
  const { app } = open();
  const queue = vi.spyOn(globalThis, "queueMicrotask");
  let selected = "";
  const drawTop = vi.fn(() => selected);
  const drag = vi.fn();
  const page: Page = {
    title: "Test", defaultFocus: "first",
    enter() {}, leave() {}, drawBottom() {}, drawTop,
    focusChanged(id) { selected = id; },
    controls: () => [
      { id: "first", label: "First", rect: { x: 0, y: 0, w: 48, h: 20 }, run() {}, drag },
      { id: "second", label: "Second", rect: { x: 48, y: 0, w: 48, h: 20 }, run() {} },
    ],
  };
  app.push(page);
  expect(frame(app)).toBe(ScreenChange.Both);
  expect(drawTop).toHaveLastReturnedWith("first");
  app.focus("second");
  expect(frame(app)).toBe(ScreenChange.Both);
  expect(drawTop).toHaveLastReturnedWith("second");

  app.notice("Saved");
  expect(frame(app)).toBe(ScreenChange.Top);
  expect(frame(app, 1499)).toBe(ScreenChange.None);
  expect(frame(app, 1)).toBe(ScreenChange.Top);
  expect(frame(app, 100)).toBe(ScreenChange.None);
  expect(queue).not.toHaveBeenCalled();

  app.touch({ phase: "down", x: 2, y: 2 });
  app.cancelTouch();
  expect(drag.mock.calls.map((call) => call[2])).toEqual(["down", "cancel"]);
  app.stop();
});

it("copies the incoming top screen only on the return transition", () => {
  const { app, screens } = open();
  reducedMotion = false;
  app.push({ title: "Test", enter() {}, leave() {}, controls: () => [], drawTop() {}, drawBottom() {} });
  frame(app, 16);
  const topCopies = () => buffers.flatMap((buffer) => buffer.drawImage.mock.calls).filter(([image]) => image === screens.top.canvas);
  expect(topCopies()).toHaveLength(1);
  app.pop();
  frame(app, 16);
  expect(topCopies()).toHaveLength(3);
  app.stop();
});

it("patches mirror button state in place while preserving text and announcements", () => {
  const mirror = flipbookControls(() => {}, () => {});
  const details = body.children[0];
  details.open = true;
  const text = { label: "Code", value: "" };
  mirror.render("Test", "Loading", [{ id: "send", label: "Send", run() {} }], text);
  const [button] = details.all("button").filter((node) => node.dataset.action);
  const [field] = details.all("input");
  field.value = "hello";
  mirror.announce("Saved");
  mirror.render("Test", "Ready", [{ id: "send", label: "Sent", disabled: true, current: true, run() {} }], text);
  expect(details.all("button").find((node) => node.dataset.action)).toBe(button);
  expect([button.textContent, button.disabled, button.attributes.get("aria-pressed")]).toEqual(["Sent", true, "true"]);
  expect(details.all("p").map((p) => p.textContent)).toEqual(["Ready", "Saved"]);
  expect(field.value).toBe("hello");
  mirror.render("Test", "Ready", [{ id: "send", label: "Send", run() {} }], text);
  expect(button.attributes.has("aria-pressed")).toBe(false);
  mirror.remove();
});

function shelf(load: (page: number, signal: AbortSignal) => Promise<{ page: number; items: number[]; hasMore: boolean }>) {
  const images = new ImageShelf(() => {});
  const thumbnail = vi.fn(async (_item: number) => new Blob());
  const collection = new Collection({
    id: "note", noun: "flipbooks", layout: "grid",
    load, key: String, label: String, open() {}, thumbnail: (item) => () => thumbnail(item),
    empty: { title: "Empty", body: "" },
  });
  const focus = vi.fn();
  collection.attach({ images, signal: new AbortController().signal, invalidate() {}, focus } as unknown as Host);
  return { collection, images, thumbnail, focus };
}

const items = (start: number, count: number) => Array.from({ length: count }, (_, i) => start + i);

it.each(["show", "back", "reload", "leave"])("handles a queued turn when a provider page is already loading (%s)", async (action) => {
  const next = pending<{ page: number; items: number[]; hasMore: boolean }>();
  const load = vi.fn(async (page: number) => page === 1 ? { page, items: items(0, 12), hasMore: true } : next.promise);
  const { collection, focus } = shelf(load);
  await flush();
  expect(collection.turn(1)).toBe(true);
  expect(collection.view).toBe(6);
  expect(collection.turn(1)).toBe(true);
  expect(load).toHaveBeenCalledTimes(2);
  if (action === "back") collection.turn(-1);
  if (action === "reload") collection.reload();
  if (action === "leave") collection.detach();
  next.resolve({ page: 2, items: items(12, 12), hasMore: false });
  await flush();
  expect(collection.view).toBe(action === "show" ? 12 : action === "leave" ? 6 : 0);
  if (action === "show") expect(focus).toHaveBeenLastCalledWith("note-12");
  else expect(focus).not.toHaveBeenCalledWith("note-12");
});

it("starts the visible six first, checks the budget for each prefetch, and stops after the wipe", async () => {
  const { collection, images, thumbnail } = shelf(async (page) => ({ page, items: items(0, 36), hasMore: false }));
  await flush();
  expect(collection.revealing()).toBe(false);
  expect(thumbnail).not.toHaveBeenCalled();
  const { ctx, translate } = canvas();
  const draw = () => {
    collection.drawState(ctx, () => ({ title: "", body: "" }), now);
    for (const control of collection.controls()) control.draw?.(ctx, { pressed: false, focused: false });
  };
  draw();
  expect(thumbnail.mock.calls.flat()).toEqual(items(0, 6));
  collection.turn(1);
  expect(thumbnail.mock.calls.flat()).toEqual(items(0, 18));
  expect(images.canPrefetch(now)).toBe(false);
  draw();
  expect(translate).not.toHaveBeenCalled();
  await flush();
  expect(collection.revealing()).toBe(true);
  draw();
  now = 200;
  expect(collection.revealing()).toBe(true);
  draw();
  expect(collection.revealing()).toBe(false);
  expect(images.canPrefetch(now)).toBe(false);
  collection.turn(1);
  expect(thumbnail).toHaveBeenCalledTimes(18);
  expect(images.canPrefetch(60_000)).toBe(true);
  now = 60_200;
  for (let i = 0; i < 7; i++) images.get(`avatar-${i}`, async () => new Blob(), now);
  collection.turn(1);
  expect(thumbnail.mock.calls.flat()).toEqual(items(0, 29));
  collection.reload();
  await flush();
  expect(thumbnail).toHaveBeenCalledTimes(29);
});

it.each([
  ["rate", 5, 5000], ["offline", undefined, 30_000], ["unreachable", undefined, 30_000],
] as const)("retries %s thumbnails only on a draw after the backoff", async (kind, retryAfter, delay) => {
  const images = new ImageShelf(() => {});
  const load = vi.fn(async () => new Blob()).mockRejectedValueOnce(new FlipbookError(kind, kind, retryAfter));
  images.get("note", load, now);
  await flush();
  now = delay - 1;
  expect(images.get("note", load, now).state).toBe("missing");
  now++;
  expect(images.peek("note")?.state).toBe("missing");
  expect(load).toHaveBeenCalledTimes(1);
  expect(images.get("note", load, now).state).toBe("loading");
  await flush();
  expect(images.peek("note")?.state).toBe("ready");
});

it("trims settled images and leaves LRU order alone when peeking", async () => {
  const images = new ImageShelf(() => {}, 2);
  const load = async () => new Blob();
  for (const key of ["first", "second", "third"]) images.get(key, load, now);
  expect(images.size).toBe(3);
  await flush();
  expect(images.size).toBe(2);
  expect(images.peek("first")).toBeUndefined();
  expect(images.peek("second")).toBeDefined();
  images.get("fourth", load, now);
  expect(images.peek("second")).toBeUndefined();
  expect(images.peek("third")).toBeDefined();
});

it("reuses Watch and the current shelf view until the list is stale", async () => {
  const source = createFixtureSource();
  const browse = vi.spyOn(source, "browse");
  const { app } = open(source);
  run(app, "watch");
  const home = app.page;
  await flush();
  frame(app);
  app.button("R", true);
  frame(app);
  expect(app.focusedControl).toBe("flipnote-6");
  run(app, "tab-popular");
  await flush();
  frame(app);
  run(app, "tab-new");
  frame(app);
  expect(app.focusedControl).toBe("flipnote-6");
  app.pop();
  frame(app);
  run(app, "watch");
  frame(app);
  expect(app.page).toBe(home);
  expect(app.focusedControl).toBe("flipnote-6");
  expect(browse).toHaveBeenCalledTimes(2);
  app.pop();
  frame(app, 300_001);
  run(app, "watch");
  await flush();
  frame(app);
  expect(app.page).toBe(home);
  expect(app.focusedControl).toBe("flipnote-0");
  expect(browse).toHaveBeenCalledTimes(3);
  app.stop();
});

it.each(["watch", "tab"] as const)("retries the first failed shelf when reopening %s", async (destination) => {
  const source = createFixtureSource();
  const browse = vi.spyOn(source, "browse");
  const { app } = open(source);
  if (destination === "watch") {
    browse.mockRejectedValueOnce(new FlipbookError("server"));
    run(app, "watch");
    await flush();
    app.pop();
    run(app, "watch");
  } else {
    run(app, "watch");
    await flush();
    browse.mockRejectedValueOnce(new FlipbookError("server"));
    run(app, "tab-popular");
    await flush();
    run(app, "tab-new");
    run(app, "tab-popular");
  }
  await flush();
  expect(browse.mock.calls.filter(([tab]) => tab === (destination === "watch" ? "new" : "popular"))).toHaveLength(2);
  expect(app.page?.controls().some(({ id }) => id === "flipnote-0")).toBe(true);
  app.stop();
});

it("keeps the sign-in error until authentication changes", async () => {
  const source = createFixtureSource({ requireAuth: true });
  const browse = vi.spyOn(source, "browse");
  const { app } = open(source);
  run(app, "watch");
  await flush();
  run(app, "recover-signin");
  app.pop();
  await flush();
  expect(browse).toHaveBeenCalledTimes(1);
  source.state.signedIn = true;
  run(app, "recover-signin");
  app.pop();
  await flush();
  expect(browse).toHaveBeenCalledTimes(2);
  app.stop();
});

it("waits for Channels focus to settle, aborts old stills, and retries on refocus", async () => {
  const source = createFixtureSource();
  const first = pending<Awaited<ReturnType<typeof source.channelFlipnotes>>>();
  const still = vi.spyOn(source, "channelFlipnotes")
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new FlipbookError("offline"));
  const { app } = open(source);
  run(app, "watch");
  run(app, "tab-channels");
  await flush();
  frame(app);
  expect(app.focusedControl).toBe("channel-0");
  frame(app, 340);
  expect(still).not.toHaveBeenCalled();
  frame(app, 11);
  expect(still).toHaveBeenCalledTimes(1);

  app.focus("channel-1");
  frame(app);
  expect(still.mock.calls[0][2].aborted).toBe(true);
  frame(app, 351);
  await flush();
  expect(still).toHaveBeenCalledTimes(2);
  app.focus("back");
  frame(app);
  app.focus("channel-1");
  frame(app);
  const last = pending<Awaited<ReturnType<typeof source.channelFlipnotes>>>();
  still.mockReturnValueOnce(last.promise);
  frame(app, 351);
  expect(still).toHaveBeenCalledTimes(3);
  app.pop();
  expect(still.mock.calls[2][2].aborted).toBe(true);
  app.stop();
});

it("repaints the single-line caret only on a visibility change and sends on riffle steps", () => {
  const { app } = open();
  const send = pending<void>();
  app.push(new TextEntryPage({ title: "Text", label: "Text", hint: "", confirm: "Send", maxLength: 10, submit: () => send.promise }));
  frame(app);
  expect(frame(app, 500)).toBe(ScreenChange.None);
  app.text("x");
  expect(frame(app)).toBe(ScreenChange.Both);
  expect(frame(app, 500)).toBe(ScreenChange.Top);
  expect(frame(app, 500)).toBe(ScreenChange.Top);
  expect(frame(app, 500)).toBe(ScreenChange.Top);
  expect(frame(app, 500)).toBe(ScreenChange.None);
  run(app, "confirm");
  expect(frame(app)).toBe(ScreenChange.Both);
  expect(frame(app, 10)).toBe(ScreenChange.None);
  expect(frame(app, 120)).toBe(ScreenChange.Top);
  expect(frame(app, 5)).toBe(ScreenChange.None);
  app.stop();
});

it("repaints the shelf and account riffles only when they step", async () => {
  const source = createFixtureSource({ signedIn: true });
  const browse = pending<Awaited<ReturnType<typeof source.browse>>>();
  const account = pending<Awaited<ReturnType<typeof source.account>>>();
  const profile = pending<Awaited<ReturnType<typeof source.creator>>>();
  vi.spyOn(source, "browse").mockReturnValue(browse.promise);
  vi.spyOn(source, "account").mockReturnValue(account.promise);
  vi.spyOn(source, "creator").mockReturnValue(profile.promise);
  vi.spyOn(source, "avatar").mockReturnValue(new Promise(() => {}));
  const { app } = open(source);
  run(app, "watch");
  expect(frame(app)).toBe(ScreenChange.Both);
  expect(frame(app, 60)).toBe(ScreenChange.None);
  expect(frame(app, 60)).toBe(ScreenChange.Both);
  expect(frame(app, 60)).toBe(ScreenChange.None);
  app.pop();
  frame(app);
  run(app, "account");
  expect(frame(app)).toBe(ScreenChange.Both);
  expect(frame(app, 60)).toBe(ScreenChange.Top);
  expect(frame(app, 60)).toBe(ScreenChange.None);

  account.resolve({ id: "user", name: "User", stars: {} });
  await flush();
  frame(app);
  run(app, "signout");
  expect(frame(app)).toBe(ScreenChange.Bottom);
  expect(frame(app, 2000)).toBe(ScreenChange.None);
  expect(frame(app, 1001)).toBe(ScreenChange.Bottom);
  expect(frame(app, 100)).toBe(ScreenChange.None);
  app.stop();
});

it("keeps the Help diagram still with reduced motion", () => {
  const { app } = open();
  run(app, "help");
  frame(app);
  expect(frame(app, 250)).toBe(ScreenChange.None);
  reducedMotion = false;
  expect(frame(app)).toBe(ScreenChange.Top);
  expect(frame(app, 250)).toBe(ScreenChange.Top);
  app.stop();
});

it("matches row-by-row rounded rectangles in a pixel array, including translucent fills", () => {
  function pixels() {
    const data = Array(24 * 24).fill(0) as number[];
    const context = {
      fillStyle: "",
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
        const opacity = context.fillStyle === "solid" ? 1 : 0.5;
        for (let row = Math.floor(y); row < y + h; row++) {
          for (let col = Math.floor(x); col < x + w; col++) {
            const at = row * 24 + col;
            const alpha = opacity * (Math.min(col + 1, x + w) - Math.max(col, x));
            data[at] += (1 - data[at]) * alpha;
          }
        }
      }),
    };
    return { data, context };
  }
  for (const [w, h, radius] of [[8, 9, 0], [1, 1, 4], [13, 19, 2], [9, 10, 5], [16, 16, 8], [8.5, 12.5, 2.5], [0, 0, 0]]) {
    for (const color of ["solid", "half"]) {
      const actual = pixels();
      const expected = pixels();
      rrectFill(actual.context as unknown as CanvasRenderingContext2D, 1.6, 1.6, w, h, radius, color);
      const r = Math.max(0, Math.min(radius, Math.floor(w / 2), Math.floor(h / 2)));
      expected.context.fillStyle = color;
      for (let j = 0; j < h; j++) {
        const edge = Math.min(j, h - 1 - j);
        const i = edge >= r ? 0 : r - Math.round(Math.sqrt(Math.max(0, r * r - (r - edge - 0.5) ** 2)));
        expected.context.fillRect(2 + i, 2 + j, w - 2 * i, 1);
      }
      expect(actual.data).toEqual(expected.data);
      if (w === 13) expect(actual.context.fillRect.mock.calls.filter(([, , width]) => width === w)).toHaveLength(1);
    }
  }
});
