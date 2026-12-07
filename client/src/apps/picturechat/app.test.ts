import { COMPOSE_LINE_H, COMPOSE_W, FAVORITE_COLORS, createBitmap, encodeBitmap, type Member } from "@dualscreen/shared";
import { expect, it, vi } from "vitest";
import { duration } from "../../motion/tokens";
import { ScreenChange, type AppContext, type TouchEvent } from "../../os/types";
import { HISTORY_RAIL, INK_AREA, TOOLS } from "./layout";
import type { NetEvent } from "./net";
import { useStore } from "../../store/profile";
import { PictureChatApp } from "./PictureChatApp";
import { PAL, roomAccent } from "./ui";

const net = vi.hoisted(() => ({
  status: "online",
  counts: [],
  room: null as number | null,
  session: "TEST",
  members: [] as Member[],
  listeners: new Set<(e: NetEvent) => void>(),
  on(listener: (e: NetEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  },
  leave() {},
}));

vi.mock("./session", () => ({ getNet: () => net, currentNet: () => net }));

function emit(e: NetEvent) {
  for (const listener of net.listeners) listener(e);
}

function screen(paint?: (color: string, x: number, y: number, w: number, h: number) => void) {
  const borders: string[] = [];
  const ctx = {
    fillStyle: "",
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
    drawImage() {},
    putImageData() {},
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    fillRect(x: number, y: number, w: number, h: number) {
      if (x === 0 && y === 0 && w === 256 && h === 1) borders.push(this.fillStyle);
      paint?.(this.fillStyle, x, y, w, h);
    },
  };
  return { ctx, borders, getContext: () => ctx };
}

it("repaints both room-list frames when the saved profile color changes", () => {
  const top = screen();
  const bottom = screen();
  const colors = () => [top.borders.at(-1), bottom.borders.at(-1)];
  const original = useStore.getState().profile.color;
  const setColor = (color: number) => useStore.getState().setProfile({ color });
  const app = new PictureChatApp();
  try {
    setColor(11);
    app.start({ screens: { top, bottom } } as unknown as AppContext);
    app.frame(0, 0);
    expect(colors()).toEqual([roomAccent(11).dark, roomAccent(11).dark]);
    setColor(4);
    app.frame(0, 1);
    expect(colors()).toEqual([roomAccent(4).dark, roomAccent(4).dark]);
  } finally {
    app.stop();
    setColor(original);
  }
});

it("follows each stroke with one continuous drawing sound and gives tools their own cues", () => {
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const app = new PictureChatApp();
  const sound = vi.fn();
  const voices: { tool: string; moves: number[]; ends: number }[] = [];
  const stroke = vi.fn((tool: string) => {
    const voice = { tool, moves: [] as number[], ends: 0 };
    voices.push(voice);
    return { move: (d: number) => voice.moves.push(d), end: () => voice.ends++ };
  });
  const draw = (phase: TouchEvent["phase"], x: number) => {
    now += 60;
    app.touch({ phase, x: INK_AREA.x + x, y: INK_AREA.y + 30 });
  };
  try {
    app.start({ sound, stroke } as unknown as AppContext);
    emit({ t: "joined", room: 0, members: [] });
    draw("down", 40);
    draw("move", 50);
    draw("move", 50);
    draw("up", 60);
    expect(app.scrapbookSelection().draft?.bmp.px[30 * COMPOSE_W + 55]).toBeTruthy();
    app.chatControls("eraser");
    draw("down", 40);
    draw("move", 50);
    draw("up", 60);
    expect(app.scrapbookSelection().draft).toBeUndefined();
    app.chatControls("thick");
    app.chatControls("pen");
    app.chatControls("pen");
    app.chatControls("clear");
    // One voice per stroke: a still stylus reports no travel, and the voice ends once on release.
    expect(voices).toEqual([
      { tool: "pen", moves: [10, 10], ends: 1 },
      { tool: "eraser", moves: [10, 10], ends: 1 },
    ]);
    expect(sound.mock.calls).toEqual([
      ["enter"], ["pen"], ["toolEraser"], ["erase"], ["toolThick"], ["toolPen"], ["toolRainbow"], ["clear"],
    ]);
  } finally {
    app.stop();
    clock.mockRestore();
  }
});

it("keeps the pencil's ink when returning from the eraser", () => {
  const app = new PictureChatApp();
  const ink = () => app.drawingTool.rainbow;
  try {
    app.start({ sound: vi.fn() } as unknown as AppContext);
    emit({ t: "joined", room: 0, members: [] });
    expect(ink()).toBe(false);
    app.chatControls("eraser");
    app.chatControls("pen");
    expect(app.drawingTool).toMatchObject({ tool: "pen", rainbow: false });

    app.chatControls("pen");
    expect(ink()).toBe(true);
    app.chatControls("eraser");
    app.chatControls("pen");
    expect(app.drawingTool).toMatchObject({ tool: "pen", rainbow: true });

    app.chatControls("pen");
    expect(ink()).toBe(false);
  } finally {
    app.stop();
  }
});

it("silences an unfinished stroke when the touch is cancelled", () => {
  const app = new PictureChatApp();
  let ends = 0;
  const stroke = () => ({ move() {}, end: () => ends++ });
  try {
    app.start({ sound: vi.fn(), stroke } as unknown as AppContext);
    emit({ t: "joined", room: 0, members: [] });
    app.touch({ phase: "down", x: INK_AREA.x + 40, y: INK_AREA.y + 30 });
    app.touch({ phase: "cancel", x: 0, y: 0 });
    expect(ends).toBe(1);
  } finally {
    app.stop();
  }
});

it("cycles only the pencil button's background and freezes its hue for reduced motion", async () => {
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const motion = { matches: false };
  vi.stubGlobal("matchMedia", () => motion);
  vi.stubGlobal("document", { createElement: () => screen() });
  const app = new PictureChatApp();
  const { x, y, w, h } = TOOLS.find(({ id }) => id === "pen")!.r;
  let background = "";
  let pencil = "";
  let fullRepaints = 0;
  const bottom = screen((color, px, py, width, height) => {
    if (px === x + 1 && py === y + 1 && width === w - 2 && height === h - 2) background = color;
    if (px === x + 6 && py === y + 9 && width === 2 && height === 1) pencil = color;
    if (px === 0 && py === 0 && width === 256 && height === 192) fullRepaints++;
  });
  try {
    app.start({ screens: { top: screen(), bottom }, sound: vi.fn() } as unknown as AppContext);
    await vi.dynamicImportSettled();
    emit({ t: "joined", room: 0, members: [] });
    app.frame(0, 0);
    expect([background, pencil]).toEqual([PAL.tealLight, PAL.text]);

    app.chatControls("pen");
    now = 1500;
    app.frame(0, 0);
    expect([background, pencil]).toEqual(["hsl(90, 70%, 82%)", PAL.text]);
    const repaints = fullRepaints;
    now = 3000;
    expect(app.frame(0, 0)).toBe(ScreenChange.Bottom);
    expect([background, pencil]).toEqual(["hsl(180, 70%, 82%)", PAL.text]);
    expect(fullRepaints).toBe(repaints);
    now = 7500;
    app.frame(0, 0);
    expect(background).toBe("hsl(90, 70%, 82%)");

    motion.matches = true;
    app.frame(0, 0);
    expect(background).toBe("hsl(180, 70%, 82%)");
    now += 1000;
    expect(app.frame(0, 0)).toBe(ScreenChange.None);

    app.chatControls("pen");
    now += duration.instant;
    app.frame(0, 0);
    expect([background, pencil]).toEqual([PAL.tealLight, PAL.text]);
  } finally {
    app.stop();
    motion.matches = false;
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("packs the upper history ticks and follows them with the cursor", () => {
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("document", { createElement: () => screen() });
  const app = new PictureChatApp();
  const ticks: [number, string][] = [];
  let markerY: number | undefined;
  const top = screen((color, x, y, w, h) => {
    if (x === 8 && w === 6 && h === 2) ticks.push([y, color]);
    if (color === PAL.tealDark && x === 2 && w === 2 && h === 5) markerY = y + 2;
  });
  const frame = () => {
    ticks.length = 0;
    now += duration.short;
    app.frame(0, now);
  };
  const send = (seq: number, color: number, lines: number) => {
    const from = { id: String(color), nickname: "Ada", color };
    const h = lines * COMPOSE_LINE_H;
    const data = encodeBitmap(createBitmap(COMPOSE_W, h));
    emit({ t: "message", msg: { id: String(seq), from, room: 0, seq, ts: now, w: COMPOSE_W, h, data } });
  };
  try {
    app.start({ screens: { top, bottom: screen() }, sound: vi.fn() } as unknown as AppContext);
    emit({ t: "joined", room: 0, members: [] });
    send(1, 4, 1);
    frame();
    expect(ticks).toEqual([[166, FAVORITE_COLORS[4]]]);

    send(2, 5, 3);
    emit({ t: "member_join", member: { id: "peer", nickname: "Lin", color: 6 } });
    send(3, 7, 2);
    frame();
    expect(ticks).toEqual([[160, FAVORITE_COLORS[4]], [163, FAVORITE_COLORS[5]], [166, FAVORITE_COLORS[7]]]);
    expect(markerY).toBe(167);

    const { r: up } = TOOLS.find(({ id }) => id === "up")!;
    for (let i = 0; i < 2; i++) {
      app.touch({ phase: "down", x: up.x + 4, y: up.y + 4 });
      app.touch({ phase: "up", x: up.x + 4, y: up.y + 4 });
    }
    frame();
    expect(markerY).toBe(164);

    const rail = HISTORY_RAIL;
    const x = rail.x + 4;
    app.touch({ phase: "down", x, y: rail.y });
    frame();
    expect(markerY).toBe(161);
    app.touch({ phase: "move", x, y: rail.y + rail.h / 2 });
    frame();
    expect(markerY).toBe(163);
    app.touch({ phase: "up", x, y: rail.y + rail.h - 1 });
    frame();
    expect(markerY).toBe(167);
  } finally {
    app.stop();
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("retargets history, accelerates a held arrow and follows the scrub rail without easing", () => {
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("document", { createElement: () => screen() });
  const app = new PictureChatApp();
  const state = app as unknown as { scroll: number; presentedLogPosition: number };
  const frame = (ms: number) => {
    now += ms;
    app.frame(ms / 1000, now);
  };
  const press = (direction: "up" | "down", phase: "down" | "up") => {
    const { r } = TOOLS.find((tool) => tool.id === direction)!;
    app.touch({ phase, x: r.x + 4, y: r.y + 4 });
  };
  try {
    app.start({ screens: { top: screen(), bottom: screen() }, sound: vi.fn() } as unknown as AppContext);
    const from = { id: "peer", nickname: "Ada", color: 4 };
    emit({ t: "joined", room: 0, members: [from] });
    const data = encodeBitmap(createBitmap(COMPOSE_W, COMPOSE_LINE_H));
    for (let seq = 1; seq <= 5; seq++) {
      emit({ t: "message", msg: { id: String(seq), from, room: 0, seq, ts: now, w: COMPOSE_W, h: COMPOSE_LINE_H, data } });
    }
    frame(duration.short);
    const newest = state.presentedLogPosition;
    press("up", "down");
    press("up", "up");
    frame(17);
    const mid = state.presentedLogPosition;
    expect(mid).toBeLessThan(newest);
    expect(mid).toBeGreaterThan(newest - (COMPOSE_LINE_H + 4));
    press("down", "down");
    press("down", "up");
    frame(0);
    expect(state.presentedLogPosition).toBe(mid);
    frame(duration.quick);
    expect(state.presentedLogPosition).toBe(newest);
    expect(state.scroll).toBe(0);

    press("up", "down");
    frame(duration.medium - 1);
    expect(state.scroll).toBe(1);
    frame(1);
    expect(state.scroll).toBe(2);
    frame(duration.quick);
    expect(state.scroll).toBe(3);
    frame(duration.quick - 16);
    expect(state.scroll).toBe(4);
    press("up", "up");
    frame(500);
    expect(state.scroll).toBe(4);

    const x = 4;
    app.touch({ phase: "down", x, y: HISTORY_RAIL.y + HISTORY_RAIL.h - 1 });
    frame(0);
    expect(state.presentedLogPosition).toBe(newest);
    app.touch({ phase: "move", x, y: HISTORY_RAIL.y + HISTORY_RAIL.h / 2 });
    frame(0);
    expect(state.presentedLogPosition).toBe(newest - 5 * (COMPOSE_LINE_H + 4) / 2);
    app.cancelTouch();
    frame(duration.quick);
    expect(Number.isInteger(state.presentedLogPosition)).toBe(true);
  } finally {
    app.stop();
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});
