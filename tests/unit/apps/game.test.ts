import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { GameApp, type GameAppDeps } from "../../../client/src/apps/game/GameApp";
import { exportGameSave } from "../../../client/src/apps/game";
import { settleGameShutdowns } from "../../../client/src/apps/game/shutdowns";
import * as library from "../../../client/src/library";
import { useLibrary } from "../../../client/src/library/useLibrary";
import { system } from "../../../client/src/os/System";
import type { AppContext, Button, TouchEvent } from "../../../client/src/os/types";
import type { EmulatorCore } from "../../../client/src/emu/types";
import { MemoryBackend } from "../library/memoryBackend";

vi.mock("../../../client/src/os/System", () => ({ system: { get activeApp() { return null; } } }));

const fakeCtx = () => ({ fillStyle: "", fillRect: vi.fn(), putImageData: vi.fn(), drawImage: vi.fn() });
const screen = () => ({ ctx: fakeCtx(), clear: vi.fn(), present: vi.fn() });

function makeCtx(): AppContext & { sounds: string[]; launched: string[] } {
  const sounds: string[] = [];
  const launched: string[] = [];
  return {
    screens: { top: screen(), bottom: screen() } as never,
    launch: (id) => launched.push(id),
    sound: (n) => sounds.push(n),
    transition: (id) => launched.push(id),
    sounds,
    launched,
  };
}

class FakeCore implements EmulatorCore {
  name = "fake";
  version = "0";
  sampleRate = 48000;
  save: Uint8Array | null = null;
  dirty = false;
  started = false;
  paused = false;
  destroyed = false;
  volume = -1;
  lid: boolean[] = [];
  inputs: unknown[] = [];
  loaded: { rom: Uint8Array; save: Uint8Array | null } | null = null;
  errorFn: ((e: Error) => void) | null = null;
  hangFlush = false;
  async init() {}
  async loadRom(rom: Uint8Array, save?: Uint8Array | null) { this.loaded = { rom, save: save ?? null }; }
  start() { this.started = true; }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  setInput(i: unknown) { this.inputs.push(i); }
  onFrame() { return () => {}; }
  onAudio() { return () => {}; }
  readSave() { this.dirty = false; return this.save ? this.save.slice() : null; }
  saveDirty() { return this.dirty; }
  flushSave() { return this.hangFlush ? new Promise<Uint8Array | null>(() => {}) : Promise.resolve(this.readSave()); }
  stats() { return { frames: 0, lastFrameMs: 0 }; }
  async destroy() { this.destroyed = true; }
  setVolume(v: number) { this.volume = v; }
  onError(fn: (e: Error) => void) { this.errorFn = fn; return () => { this.errorFn = null; }; }
  /** The game writes its battery save. */
  write(bytes: number[]) { this.save = new Uint8Array(bytes); this.dirty = true; }
}

class FakeHost {
  buttons: Array<[Button, boolean]> = [];
  touches: TouchEvent[] = [];
  lid: boolean[] = [];
  attached = false;
  released = 0;
  changed = false;
  attach() { this.attached = true; }
  detach() { this.attached = false; }
  consumeChanged() { const c = this.changed; this.changed = false; return c; }
  button(b: Button, d: boolean) { this.buttons.push([b, d]); }
  touchEvent(e: TouchEvent) { this.touches.push(e); }
  cancelTouch() {}
  setLid(closed: boolean) { this.lid.push(closed); }
  release() { this.released++; }
}

const CARD = { cartridgeId: "c1", gameId: "g1", label: "Test" };

function setup(over: Partial<GameAppDeps> & { rom?: Uint8Array | null; save?: Uint8Array | null; writeFails?: boolean; saveReadFails?: boolean } = {}) {
  const core = new FakeCore();
  const host = new FakeHost();
  const writes: Uint8Array[] = [];
  let failWrites = over.writeFails ?? false;
  const volumeFns = new Set<(v: number) => void>();
  let consoleFn: ((s: { lidOpen: boolean }) => void) | null = null;
  const deps: GameAppDeps = {
    cartridge: () => CARD,
    library: async () => ({
      readRom: async () => (over.rom === undefined ? new Uint8Array([1, 2, 3]) : over.rom),
      readSave: async () => {
        if (over.saveReadFails) throw new Error("UnknownError");
        return over.save ? { gameId: "g1", data: over.save, updatedAt: 0, generation: 1 } : null;
      },
      writeSave: async (_g, data) => {
        if (failWrites) throw new Error("QuotaExceededError");
        writes.push(data.slice());
        return { gameId: "g1", data, updatedAt: 0, generation: writes.length };
      },
    }),
    createCore: async () => core,
    createHost: async () => host as never,
    watchConsole: (fn) => { consoleFn = fn; fn({ lidOpen: true }); return () => { consoleFn = null; }; },
    volume: () => 0.7,
    onVolume: (fn) => { volumeFns.add(fn); return () => volumeFns.delete(fn); },
    ...over,
  };
  const app = new GameApp(deps);
  const ctx = makeCtx();
  return {
    app, ctx, core, host, writes,
    setVolume: (v: number) => volumeFns.forEach((f) => f(v)),
    setLid: (open: boolean) => consoleFn?.({ lidOpen: open }),
    failWrites: (v: boolean) => { failWrites = v; },
  };
}

/** Wait for the core to finish loading; a fixed number of ticks is too short on slow CI machines. */
const running = (app: { state: { phase: string } }) => vi.waitFor(() => expect(app.state.phase).toBe("running"));
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

describe("GameApp", () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useLibrary.setState({ saveError: null });
  });

  it("boots the inserted card with its save and routes input", async () => {
    const t = setup({ save: new Uint8Array([9, 9]) });
    t.app.start(t.ctx);
    await settle();
    expect(t.app.state.phase).toBe("running");
    expect(t.core.loaded?.save).toEqual(new Uint8Array([9, 9]));
    expect(t.core.started).toBe(true);
    expect(t.host.attached).toBe(true);
    expect(t.core.volume).toBe(0.7);
    t.app.button("A", true);
    t.app.touch({ phase: "down", x: 10, y: 20 });
    expect(t.host.buttons).toEqual([["A", true]]);
    expect(t.host.touches).toHaveLength(1);
    t.setVolume(0.2);
    expect(t.core.volume).toBe(0.2);
  });

  it("goes back to the menu if the slot is empty", () => {
    const t = setup({ cartridge: () => null });
    t.app.start(t.ctx);
    expect(t.ctx.launched).toEqual(["menu"]);
  });

  it("selects the Advance core and forwards shoulder buttons while ignoring touch", async () => {
    const core = new FakeCore();
    const createCore = vi.fn(async () => core);
    const t = setup({ cartridge: () => ({ ...CARD, platform: "gba" }), createCore });
    t.app.start(t.ctx);
    await settle();
    expect(t.app.state.phase).toBe("running");
    expect(createCore).toHaveBeenCalledWith("gba");
    t.app.button("L", true);
    t.app.button("R", true);
    t.app.touch({ phase: "down", x: 10, y: 20 });
    expect(t.host.buttons).toEqual([["L", true], ["R", true]]);
    expect(t.host.touches).toEqual([]);
    await t.app.cartridgeRemoved();
  });

  it("shows a readable error when the ROM is missing", async () => {
    const t = setup({ rom: null });
    t.app.start(t.ctx);
    await settle();
    expect(t.app.state.phase).toBe("error");
    expect(t.app.state.message?.detail).toMatch(/missing/);
    expect(t.app.frame(0, 0)).toBe(true);
    expect(t.ctx.sounds).toContain("error");
  });

  it("won't start a game whose existing save can't be read, so autosaves can't replace it", async () => {
    let created = false;
    const t = setup({ saveReadFails: true, createCore: async () => { created = true; throw new Error("unexpected"); } });
    t.app.start(t.ctx);
    await settle();
    expect(t.app.state.phase).toBe("error");
    expect(t.app.state.message?.detail).toMatch(/save couldn't be read/);
    expect(created).toBe(false);
    expect(t.writes).toEqual([]);
  });

  it("reports an unsupported browser when the core can't be created", async () => {
    const t = setup({ createCore: async () => { throw new Error("no wasm"); } });
    t.app.start(t.ctx);
    await settle();
    expect(t.app.state.phase).toBe("error");
    expect(t.app.state.message?.lines.join(" ")).toMatch(/can't run/);
  });

  it("reports a launch error and destroys the core when loading the host fails", async () => {
    const createHost = vi.fn(async () => { throw new Error("Could not load module"); });
    const t = setup({ createHost });
    t.app.start(t.ctx);
    await settle();
    expect(t.app.state.phase).toBe("error");
    expect(t.app.state.message?.detail).toContain("Could not load module");
    expect(t.core.destroyed).toBe(true);
    expect(t.core.started).toBe(false);
  });

  it("writes the save when the game changes it, and skips identical saves", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const t = setup();
    t.app.start(t.ctx);
    await settle();
    t.core.write([1, 2, 3]);
    vi.advanceTimersByTime(1600);
    await settle();
    expect(t.writes).toEqual([new Uint8Array([1, 2, 3])]);
    t.core.dirty = true; // same bytes rewritten
    vi.advanceTimersByTime(1600);
    await settle();
    expect(t.writes).toHaveLength(1);
  });

  it("flushes the save before the card is pulled", async () => {
    const t = setup();
    t.app.start(t.ctx);
    await settle();
    t.core.save = new Uint8Array([7]); // written but not yet polled
    await t.app.cartridgeRemoved();
    expect(t.writes.at(-1)).toEqual(new Uint8Array([7]));
    expect(t.core.destroyed).toBe(true);
    expect(t.host.attached).toBe(false);
  });

  it("flushes on power off (stop) and is idempotent", async () => {
    const t = setup();
    t.app.start(t.ctx);
    await settle();
    t.core.save = new Uint8Array([5]);
    t.app.stop();
    t.app.stop();
    await t.app.closed;
    expect(t.writes).toEqual([new Uint8Array([5])]);
    expect(t.core.destroyed).toBe(true);
  });

  it("waits for the previous instance to commit its save before reading on relaunch", async () => {
    let finishWrite!: () => void;
    const canWrite = new Promise<void>((resolve) => { finishWrite = resolve; });
    let save: library.SaveRecord = { gameId: CARD.gameId, data: Uint8Array.of(1), updatedAt: 0, generation: 1 };
    const readSave = vi.fn(async () => save);
    const writeSave = vi.fn(async (_gameId: string, data: Uint8Array) => {
      await canWrite;
      save = { ...save, data, generation: 2 };
      return save;
    });
    const deps = { library: async () => ({ readRom: async () => Uint8Array.of(1), readSave, writeSave }) };
    const first = setup(deps);
    const pause = vi.spyOn(first.core, "pause");
    const snapshot = vi.spyOn(first.core, "flushSave");
    first.app.start(first.ctx);
    await running(first.app);
    first.core.write([2]);
    first.app.stop();
    await settle();
    expect(writeSave).toHaveBeenCalledTimes(1);
    const next = setup(deps);
    next.app.start(next.ctx);
    await settle();
    const readsWhileSaving = readSave.mock.calls.length;
    finishWrite();
    await first.app.closed;
    await settle();
    const loaded = next.core.loaded;
    next.app.stop();
    await next.app.closed;

    expect(readsWhileSaving).toBe(1);
    expect(pause).toHaveBeenCalledBefore(snapshot);
    expect(loaded?.save).toEqual(Uint8Array.of(2));
  });

  it("lets a backup wait for a powered-off game to commit its final save", async () => {
    let finishWrite!: () => void;
    const canWrite = new Promise<void>((resolve) => { finishWrite = resolve; });
    const writeSave = vi.fn(async (gameId: string, data: Uint8Array) => {
      await canWrite;
      return { gameId, data, updatedAt: 0, generation: 1 };
    });
    const { app, core, ctx } = setup({ library: async () => ({ readRom: async () => Uint8Array.of(1), readSave: async () => null, writeSave }) });
    app.start(ctx);
    await running(app);
    core.write([3]);
    app.stop();
    let settled = false;
    const backup = settleGameShutdowns().then(() => { settled = true; });
    await settle();
    expect(settled).toBe(false);
    finishWrite();
    await backup;
    expect(writeSave).toHaveBeenCalledWith(CARD.gameId, Uint8Array.of(3));
  });

  it("exports a powered-off game's final save once its shutdown commits", async () => {
    let finishWrite!: () => void;
    const canWrite = new Promise<void>((resolve) => { finishWrite = resolve; });
    let stored: Uint8Array | null = null;
    const writeSave = vi.fn(async (gameId: string, data: Uint8Array) => {
      await canWrite;
      stored = data;
      return { gameId, data, updatedAt: 0, generation: 1 };
    });
    vi.spyOn(library, "getLibrary").mockReturnValue({
      exportSave: async () => stored ? new Blob([new Uint8Array(stored)]) : null,
    } as unknown as ReturnType<typeof library.getLibrary>);
    const { app, core, ctx } = setup({ library: async () => ({ readRom: async () => Uint8Array.of(1), readSave: async () => null, writeSave }) });
    app.start(ctx);
    await running(app);
    core.write([4]);
    app.stop();
    const exported = exportGameSave(CARD.gameId);
    await settle();
    finishWrite();
    const blob = await exported;
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(Uint8Array.of(4));
  });

  it("falls back to the mirrored save when the core does not answer", async () => {
    const t = setup();
    t.app.start(t.ctx);
    await settle();
    t.core.save = new Uint8Array([4]);
    t.core.hangFlush = true;
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const done = t.app.cartridgeRemoved();
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(t.writes.at(-1)).toEqual(new Uint8Array([4]));
  });

  it("retries a failed save write on the next flush", async () => {
    const t = setup({ writeFails: true });
    t.app.start(t.ctx);
    await running(t.app);
    t.core.save = new Uint8Array([3]);
    await t.app.flush();
    expect(t.app.saveError).toMatch(/out of storage/);
    t.failWrites(false);
    await t.app.flush();
    expect(t.writes).toEqual([new Uint8Array([3])]);
    expect(t.app.saveError).toBeNull();
  });

  it("keeps retrying a failed save on the poll and reports recovery", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const statuses: Array<string | null> = [];
    const t = setup({ writeFails: true, onSaveStatus: (e) => statuses.push(e) });
    t.app.start(t.ctx);
    await settle();
    t.core.write([6]);
    vi.advanceTimersByTime(1600);
    await settle();
    expect(statuses).toEqual(["This device is out of storage space."]);
    t.failWrites(false);
    vi.advanceTimersByTime(1600); // the game wrote nothing new; the poll retries anyway
    await settle();
    expect(t.writes).toEqual([new Uint8Array([6])]);
    expect(statuses.at(-1)).toBeNull();
  });

  it("clears a shared save error when a new instance saves successfully", async () => {
    const onSaveStatus = (saveError: string | null) => useLibrary.setState({ saveError });
    const first = setup({ writeFails: true, onSaveStatus });
    first.app.start(first.ctx);
    await running(first.app);
    first.core.write([1]);
    first.app.stop();
    await first.app.closed;
    expect(useLibrary.getState().saveError).toMatch(/out of storage/);

    const next = setup({ onSaveStatus });
    next.app.start(next.ctx);
    await running(next.app);
    next.core.write([2]);
    next.app.stop();
    await next.app.closed;
    expect(next.writes).toEqual([Uint8Array.of(2)]);
    expect(useLibrary.getState().saveError).toBeNull();
  });

  it.each([false, true])("exports the live save after a failed write (previous save: %s)", async (previous) => {
    const backend = new MemoryBackend();
    const stored = library.createLibrary(backend);
    const oldData = previous ? Uint8Array.of(1) : undefined;
    if (oldData) await stored.writeSave(CARD.gameId, oldData);
    await stored.writeSave("other-game", Uint8Array.of(3));
    const writeSave = vi.spyOn(stored, "writeSave");
    vi.spyOn(library, "getLibrary").mockReturnValue(stored);
    const t = setup({ library: async () => ({ ...stored, readRom: async () => Uint8Array.of(1) }) });
    vi.spyOn(system, "activeApp", "get").mockReturnValue(t.app);
    t.app.start(t.ctx);
    await running(t.app);
    backend.quotaOnStore = "saves";
    t.core.write([2]);
    await t.app.flush();
    expect(t.app.saveError).toMatch(/out of storage/);

    try {
      const activeSave = await exportGameSave(CARD.gameId);
      expect(await activeSave?.arrayBuffer()).toEqual(Uint8Array.of(2).buffer);
      expect((await stored.readSave(CARD.gameId))?.data).toEqual(oldData);
      expect(writeSave).toHaveBeenCalledTimes(1);
      const otherSave = await exportGameSave("other-game");
      expect(await otherSave?.arrayBuffer()).toEqual(Uint8Array.of(3).buffer);
    } finally {
      backend.quotaOnStore = undefined;
      t.app.stop();
      await t.app.closed;
    }
  });

  it("forwards the lid to the core", async () => {
    const t = setup();
    t.app.start(t.ctx);
    await settle();
    t.setLid(false);
    t.setLid(true);
    expect(t.host.lid).toEqual([false, true, false]); // initial sync, close, open
  });

  it("shows an error and keeps the last save when the core crashes", async () => {
    const t = setup();
    t.app.start(t.ctx);
    await settle();
    t.core.save = new Uint8Array([8]);
    t.core.errorFn?.(new Error("RuntimeError: unreachable"));
    await settle();
    expect(t.app.state.phase).toBe("error");
    expect(t.writes.at(-1)).toEqual(new Uint8Array([8]));
    expect(t.app.frame(0, 0)).toBe(true);
    t.app.button("A", true);
    expect(t.host.buttons).toEqual([]);
  });

  it("stopping during load destroys the core it was creating", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const core = new FakeCore();
    const t = setup({ createCore: async () => { await gate; return core; } });
    t.app.start(t.ctx);
    await settle();
    t.app.stop();
    release();
    await settle();
    expect(core.destroyed).toBe(true);
    expect(core.started).toBe(false);
  });

  it.each(["power-off", "ejection"])("cleans up after initialization settles on %s", async (action) => {
    const t = setup();
    let finishInit!: () => void;
    const initializing = new Promise<void>((resolve) => { finishInit = resolve; });
    const init = vi.spyOn(t.core, "init").mockReturnValue(initializing);
    const flushSave = vi.spyOn(t.core, "flushSave");
    t.app.start(t.ctx);
    await settle();
    expect(init).toHaveBeenCalledOnce();

    if (action === "power-off") t.app.stop();
    const stopped = action === "ejection" ? t.app.cartridgeRemoved() : t.app.closed;
    await settle();
    const destroyedDuringInit = t.core.destroyed;
    finishInit();
    await stopped;
    await settle();
    expect(destroyedDuringInit).toBe(false);
    expect(t.core.destroyed).toBe(true);
    expect(t.core.loaded).toBeNull();
    expect(t.core.started).toBe(false);
    expect(flushSave).not.toHaveBeenCalled();
  });
});
