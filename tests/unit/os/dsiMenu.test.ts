import { afterEach, expect, it, vi } from "vitest";
import { DSiMenuApp } from "../../../client/src/os/apps/DSiMenuApp";
import { SettingsApp } from "../../../client/src/os/apps/SettingsApp";
import { ScreenChange, type AppContext, type TouchEvent } from "../../../client/src/os/types";
import { duration } from "../../../client/src/motion/tokens";
import { SLOT_STEP } from "../../../client/src/os/ui/dsiCarousel";
import { useStore } from "../../../client/src/store/profile";
import { useLibrary } from "../../../client/src/library/useLibrary";

vi.mock("../../../client/src/os/System", () => ({
  system: { now: () => clock, awake: true, cartridge: null, hasApp: () => false, subscribe: () => () => {} },
}));

const original = useStore.getState();
let clock = new Date(2026, 0, 1, 12, 0);
afterEach(() => {
  vi.restoreAllMocks();
  useStore.setState(original);
  useLibrary.setState({ downloadedTitles: [] });
  clock = new Date(2026, 0, 1, 12, 0);
});

function context() {
  const screen = () => ({ ctx: {
    fillRect: vi.fn(), beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {},
    stroke() {}, arcTo() {}, roundRect() {}, arc() {}, save() {}, restore() {}, translate() {}, scale() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  } });
  return { screens: { top: screen(), bottom: screen() }, sound: vi.fn(), launch: vi.fn(), transition: vi.fn() };
}

it("rejects a combining-only message in Settings and leaves it editable", () => {
  useStore.getState().setProfile({ message: "" });
  const app = new SettingsApp("setup");
  const ctx = context();
  app.start(ctx as unknown as AppContext);
  app.button("A", true); // colour
  app.button("A", true); // birthday
  app.text("A");
  app.text("\n"); // nickname
  app.text("\u3099");
  app.text("\n");
  expect(useStore.getState().profile.message).toBe("");
  expect(app.wantsText()).toBe(true);
  expect(ctx.sound).toHaveBeenLastCalledWith("error");
  expect(ctx.transition).not.toHaveBeenCalled();

  app.text("\b");
  app.text("は");
  app.text("\u3099");
  app.text("\n");
  expect(useStore.getState().profile.message).toBe("ば");
  expect(ctx.transition).toHaveBeenCalledWith("menu");
});

it("selects the same DSi slot from separately delivered and batched pointer samples", () => {
  const samples = [
    { phase: "down", x: 128, y: 115, timeStamp: 0 },
    { phase: "move", x: 108, y: 115, timeStamp: 50 },
    { phase: "move", x: 88, y: 115, timeStamp: 100 },
    { phase: "up", x: 88, y: 115, timeStamp: 110 },
  ] as const satisfies readonly (TouchEvent & { timeStamp: number })[];
  const now = vi.spyOn(performance, "now");
  const select = (delivery: number[], times: number[] = samples.map((sample) => sample.timeStamp)) => {
    const app = new DSiMenuApp();
    const ctx = context();
    app.start(ctx as unknown as AppContext);
    app.frame(0.3);
    samples.forEach((sample, i) => {
      now.mockReturnValue(delivery[i]);
      app.touch({ ...sample, timeStamp: times[i] });
    });
    app.button("A", true);
    app.frame(0.3);
    return ctx.transition.mock.calls.map(([id]) => id);
  };
  expect(select([0, 50, 100, 110])).toEqual(["settings"]);
  expect(select([0, 100, 100, 110])).toEqual(["settings"]);
  // A fast move still flicks (past Shop to Flipbook) if the release sample is fresh and snaps in place if it is stale.
  expect(select([0, 10, 20, 30], [0, 10, 20, 30])).toEqual(["flipbook"]);
  expect(select([0, 10, 20, 30], [0, 10, 20, 150])).toEqual(["settings"]);
});

it("skips settled DSi redraws and wakes for input, the displayed minute, and the alarm", () => {
  useStore.getState().setSettings({ alarm: { enabled: true, hour: 12, minute: 1 } });
  const ctx = context();
  const app = new DSiMenuApp();
  app.start(ctx as unknown as AppContext);
  expect(app.frame(0.3)).toBe(ScreenChange.Both);
  expect(app.frame(0.016)).toBe(false);
  for (const { ctx: screen } of Object.values(ctx.screens)) screen.fillRect.mockClear();
  for (let i = 0; i < 60; i++) expect(app.frame(0.016)).toBe(false);
  for (const { ctx: screen } of Object.values(ctx.screens)) expect(screen.fillRect).not.toHaveBeenCalled();

  app.button("RIGHT", true);
  expect(app.frame(0.016)).toBe(ScreenChange.Both);
  expect(app.frame(0.3)).toBe(ScreenChange.Both);
  expect(app.frame(0.016)).toBe(false);

  clock = new Date(2026, 0, 1, 12, 1);
  expect(app.frame(0.016)).toBe(ScreenChange.Both);
  expect(ctx.sound).toHaveBeenLastCalledWith("alarm");
  expect(app.frame(0.016)).toBe(false);
  app.button("B", true);
  expect(app.frame(0.016)).toBe(ScreenChange.Bottom);
  expect(app.frame(0.016)).toBe(false);
});

it("updates the carousel when a title installs and reaches software beyond the initial slots", () => {
  const ctx = context();
  const app = new DSiMenuApp();
  app.start(ctx as unknown as AppContext);
  app.restoreMenuSelection("shop");
  app.frame(0);

  useLibrary.setState({
    downloadedTitles: Array.from({ length: 20 }, (_, i) => ({
      gameId: `game-${i}`, label: `Downloaded title ${i}`, createdAt: i,
    })),
  });
  expect(app.frame(0)).toBe(ScreenChange.Both);
  expect(app.menuSelection()).toBe("shop");
  for (let i = 0; i < 21; i++) app.button("RIGHT", true);
  expect(app.menuSelection()).toBe("downloaded:game-19");
  app.button("A", true);
  expect(ctx.transition).toHaveBeenCalledWith("game");
  app.transitionCancelled();
});

it.each([30, 60, 120])("retargets the icon row in flight at %i Hz", (hz) => {
  const app = new DSiMenuApp();
  app.start(context() as unknown as AppContext);
  app.restoreMenuSelection("picturechat");
  const offset = () => (app as unknown as { offset: number }).offset;
  app.frame(0);
  app.button("RIGHT", true);
  app.frame(1 / hz);
  const before = offset();
  expect(before).toBeGreaterThan(0);
  expect(before).toBeLessThan(SLOT_STEP);
  app.button("LEFT", true);
  app.frame(0);
  expect(offset()).toBe(before);
  for (let frames = 0; frames <= Math.ceil(duration.short * hz / 1000); frames++) {
    const last = offset();
    app.frame(1 / hz);
    expect(offset()).toBeLessThanOrEqual(last);
    expect(offset()).toBeGreaterThanOrEqual(0);
  }
  expect(offset()).toBe(0);
});

it("rejects a nickname the server would refuse, so a saved name can always join", () => {
  useStore.getState().setProfile({ nickname: "Before" });
  const app = new SettingsApp("setup");
  const ctx = context();
  app.start(ctx as unknown as AppContext);
  app.button("A", true); // colour
  app.button("A", true); // birthday
  for (let i = 0; i < 12; i++) app.text("\b"); // clear the drafted name
  app.text("゙"); // a lone combining mark
  app.text("\n");
  expect(useStore.getState().profile.nickname).toBe("Before");
  expect(app.wantsText()).toBe(true);
  expect(ctx.sound).toHaveBeenLastCalledWith("error");

  app.text("\b");
  app.text("A");
  app.text("\n");
  expect(useStore.getState().profile.nickname).toBe("A");
});
