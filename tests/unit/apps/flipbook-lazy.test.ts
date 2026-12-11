import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FlipbookApp } from "../../../client/src/apps/flipbook/FlipbookApp";
import type { Page } from "../../../client/src/apps/flipbook/host";
import { loadAccount, loadHelp, loadSearch, loadTextEntry, loadViewer, pageLoader } from "../../../client/src/apps/flipbook/pageLoaders";
import type { AppContext } from "../../../client/src/os/types";
import { createFixtureSource } from "../../fixtures/flipbook/source";

vi.mock("../../../client/src/os/System", () => ({ system: {} }));
vi.mock("../../../client/src/motion/tokens", async (load) => ({ ...await load<object>(), prefersReducedMotion: () => true }));
vi.mock("../../../client/src/apps/flipbook/controls", () => ({
  flipbookControls: () => ({ open: true, announce, clearStatus() {}, render, remove() {} }),
}));

const announce = vi.fn(), render = vi.fn(), sound = vi.fn();
const canvas = new Proxy({}, { get: () => () => {} });
const stubPage = (title: string): Page => ({
  title, enter: vi.fn(), leave() {}, controls: () => [], drawTop() {}, drawBottom() {},
});
let app: FlipbookApp;
let source: ReturnType<typeof createFixtureSource>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => canvas }) });
  source = createFixtureSource();
  app = new FlipbookApp(undefined, { source });
  app.start({ screens: { top: { ctx: canvas }, bottom: { ctx: canvas } }, sound, transition: vi.fn() } as unknown as AppContext);
  app.frame(0.016);
});

afterEach(() => {
  app.stop();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps the current page live, shows a notice for slow loads and pushes a warmed page synchronously", async () => {
  const pending = Promise.withResolvers<{ make: () => Page }>();
  const importPage = vi.fn(() => pending.promise);
  const load = pageLoader(importPage);
  const oldPage = app.page;
  const next = stubPage("Help");
  const duplicate = vi.fn(() => stubPage("Duplicate"));
  load.warm();
  app.pushLazy(load, ({ make }) => make());
  app.pushLazy(load, duplicate);

  expect(app.page).toBe(oldPage);
  expect(importPage).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(149);
  expect(announce).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(announce).not.toHaveBeenCalled();
  app.invalidate(false, true);
  app.frame(0.016);
  await Promise.resolve();
  expect(render.mock.lastCall?.[1]).toBe("Opening…");
  expect(next.enter).not.toHaveBeenCalled();

  pending.resolve({ make: () => next });
  await load();
  expect(app.page).toBe(next);
  expect(next.enter).toHaveBeenCalledTimes(1);
  expect(duplicate).not.toHaveBeenCalled();
  app.pop();
  const reopened = stubPage("Help");
  app.pushLazy(load, () => reopened);
  expect(app.page).toBe(reopened);
});

it("opens only the latest target when two controls use the same pending chunk", async () => {
  const pending = Promise.withResolvers<object>();
  const load = pageLoader(() => pending.promise);
  const first = vi.fn(() => stubPage("First"));
  const second = stubPage("Second");
  app.pushLazy(load, first, "first");
  app.pushLazy(load, () => second, "second");
  pending.resolve({});
  await load();
  expect(first).not.toHaveBeenCalled();
  expect(app.page).toBe(second);
});

it.each(["back", "replace", "exit", "stop"] as const)("ignores a load that completes after %s", async (action) => {
  if (action === "back") app.push(stubPage("Shelf"));
  const pending = Promise.withResolvers<object>();
  const load = pageLoader(() => pending.promise);
  const make = vi.fn(() => stubPage("Late"));
  app.pushLazy(load, make);

  if (action === "back") app.button("B", true);
  if (action === "replace") app.replace(stubPage("Replacement"));
  if (action === "exit") app.exit();
  if (action === "stop") app.stop();
  vi.advanceTimersByTime(150);
  pending.resolve({});
  await load();
  expect(make).not.toHaveBeenCalled();
  expect(announce).not.toHaveBeenCalled();
});

it("reports a failed import on the current page and retries it on the next tap", async () => {
  const importPage = vi.fn<() => Promise<object>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
  const load = pageLoader(importPage);
  const oldPage = app.page;
  const next = stubPage("Help");
  app.pushLazy(load, () => next);
  await expect(load()).rejects.toThrow("offline");
  expect(app.page).toBe(oldPage);
  expect(sound).toHaveBeenCalledWith("error");
  await Promise.resolve();
  expect(render.mock.lastCall?.[1]).toBe("Couldn't open that. Check your connection.");
  vi.advanceTimersByTime(150);
  expect(announce).not.toHaveBeenCalled();

  app.pushLazy(load, () => next);
  await load();
  expect(app.page).toBe(next);
  expect(importPage).toHaveBeenCalledTimes(2);
});

it("retries a failed warm-up without a sound or notice", async () => {
  const importPage = vi.fn<() => Promise<object>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
  const load = pageLoader(importPage);
  load.warm();
  load.warm();
  expect(importPage).toHaveBeenCalledTimes(1);
  await expect(load()).rejects.toThrow("offline");
  expect(sound).not.toHaveBeenCalled();
  expect(announce).not.toHaveBeenCalled();
  await expect(load()).resolves.toEqual({});
});

it("warms deferred controls on pointer-down and directional focus without opening them", () => {
  const warm = vi.spyOn(loadHelp, "warm").mockImplementation(() => {});
  const title = app.page;
  const { x, y } = title.controls().find(({ id }) => id === "help")!.rect;
  app.touch({ phase: "down", x: x + 1, y: y + 1 });
  expect(warm).toHaveBeenCalledTimes(1);
  app.cancelTouch();
  app.focus("account");
  app.frame(0.016);
  app.button("LEFT", true);
  expect(app.focusedControl).toBe("help");
  expect(warm).toHaveBeenCalledTimes(2);
  expect(app.page).toBe(title);
  expect(source.state.calls).toEqual([]);
});

it.each([false, true])("warms the viewer on the first Watch frame unless saveData is %s", (saveData) => {
  const warm = vi.spyOn(loadViewer, "warm").mockImplementation(() => {});
  vi.stubGlobal("navigator", { connection: { saveData } });
  app.page.controls().find(({ id }) => id === "watch")!.run();
  expect(warm).not.toHaveBeenCalled();
  app.frame(0.016);
  app.frame(0.016);
  expect(warm).toHaveBeenCalledTimes(saveData ? 0 : 1);
  expect(source.state.calls).toEqual(["browse"]);
  expect(fetch).not.toHaveBeenCalled();
});

it("opens login code entry synchronously after Search has loaded the keyboard", async () => {
  expect(loadTextEntry.loaded).toBeUndefined();
  await loadSearch();
  await loadAccount();
  app.page.controls().find(({ id }) => id === "account")!.run();
  app.page.controls().find(({ id }) => id === "code")!.run();
  expect(app.page.title).toBe("Login code");
});
