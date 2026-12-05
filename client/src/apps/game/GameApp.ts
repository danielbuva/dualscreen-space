import { SCREEN_W } from "@dualscreen/shared";
import type { App, AppContext, Button, CartridgeAwareApp, InsertedCartridge, TouchEvent } from "../../os/types";
import type { EmulatorCore } from "../../emu/types";
import type { GameHost } from "../../emu/GameHost";
import type { CartridgePlatform, GameLibrary } from "../../library/types";
import { drawText, measure } from "../../screens/font";
import { pendingShutdowns } from "./shutdowns";

/**
 * Runs the game on the card in the DS slot, on the console's own screens.
 *
 * Save integrity comes first: the battery save is written to the library
 * whenever the game changes it (debounced), and flushed before anything that
 * can end the session — card removal, power off, leaving the page, a hidden
 * tab. The emulator code is loaded lazily, so PictureChat alone never fetches it.
 *
 * Like the hardware there is no "quit": you power off (or pull the card).
 */

/** How the app talks to the rest of the console; injectable for tests. */
type GameCartridge = InsertedCartridge & { platform?: CartridgePlatform };

export interface GameAppDeps {
  cartridge(): GameCartridge | null;
  library(): Promise<Pick<GameLibrary, "readRom" | "readSave" | "writeSave">>;
  createCore(platform: CartridgePlatform): Promise<EmulatorCore>;
  createHost(core: EmulatorCore, ctx: AppContext): Promise<GameHost>;
  /** Console lid / power observer: returns an unsubscribe. */
  watchConsole(fn: (s: { lidOpen: boolean }) => void): () => void;
  volume(): number;
  onVolume(fn: (v: number) => void): () => void;
  /** Tell the player when saving fails (null once a save succeeds again). */
  onSaveStatus?(error: string | null): void;
}

type Phase = "loading" | "running" | "error" | "stopped";

/** Optional crash hook (WasmCore implements it). */
type CrashAware = EmulatorCore & { onError?(fn: (e: Error) => void): () => void };

const SAVE_POLL_MS = 1500;
const FLUSH_TIMEOUT_MS = 2500;

export class GameApp implements CartridgeAwareApp {
  readonly id = "game";
  private ctx!: AppContext;
  private phase: Phase = "loading";
  private card: GameCartridge | null = null;
  private core: CrashAware | null = null;
  private host: GameHost | null = null;
  private message: { lines: string[]; detail?: string } | null = null;
  private dirtyScreens = true;
  private loadingSince = 0;
  private loadingShown = false;
  private offs: Array<() => void> = [];
  private savePoll: ReturnType<typeof setInterval> | null = null;
  private lastSaved: Uint8Array | null = null;
  private writing: Promise<void> = Promise.resolve();
  private initializing: Promise<void> | null = null;
  private closing: Promise<void> | null = null;
  private saveReadForExport = false;
  private paused = false;
  /** Last save error (shown in the Games panel by tests / dev tools). */
  saveError: string | null = null;

  constructor(private deps: GameAppDeps) {}

  start(ctx: AppContext) {
    this.ctx = ctx;
    this.card = this.deps.cartridge();
    this.loadingSince = performance.now();
    if (!this.card) {
      // Nothing in the slot (e.g. pulled during the launch transition).
      ctx.launch("menu");
      return;
    }
    void this.boot(this.card);
  }

  private async boot(card: GameCartridge) {
    let rom: Uint8Array | null = null;
    let save: Uint8Array | null = null;
    let saveUnreadable = false;
    try {
      const pending = pendingShutdowns.get(card.gameId);
      if (pending) await pending;
      if (this.phase !== "loading") return;
      const lib = await this.deps.library();
      rom = await lib.readRom(card.gameId);
      try {
        // Resolves to null when the game has no save; a rejection means it couldn't be read.
        save = (await lib.readSave(card.gameId))?.data ?? null;
      } catch {
        saveUnreadable = true;
      }
    } catch {
      rom = null;
    }
    if (this.phase !== "loading") return;
    if (saveUnreadable) {
      // Starting fresh would let autosaves overwrite the progress we couldn't read.
      return this.fail(["The save data can't be read."], "The game's save couldn't be read, so the game wasn't started and your save is untouched. Try again.");
    }
    if (!rom) {
      return this.fail(["This card can't be read."], "The game file is missing from this device. Import it again in Games.");
    }
    this.lastSaved = save ? save.slice() : null;

    let core: CrashAware;
    try {
      core = (await this.deps.createCore(card.platform ?? "nds")) as CrashAware;
    } catch {
      return this.fail(["This browser can't run", "this game."], "WebAssembly is unavailable or blocked.");
    }
    if (this.phase !== "loading") return void core.destroy().catch(() => {});
    this.core = core;
    if (core.onError) this.offs.push(core.onError((e) => this.crashed(e)));
    let host: GameHost;
    try {
      this.initializing = core.init();
      await this.initializing;
      if (this.phase !== "loading") return;
      await core.loadRom(rom, save);
      if (this.phase !== "loading") return;
      host = await this.deps.createHost(core, this.ctx);
    } catch (e) {
      if (this.phase === "loading") {
        this.fail(["An error has occurred.", "", "Hold down the POWER Button", "to turn the system off."],
          `The game couldn't start (${e instanceof Error ? e.message : "unknown error"}).`);
      }
      return;
    } finally {
      this.initializing = null;
      if (!this.closing && this.phase !== "loading") {
        for (const off of this.offs.splice(0)) off();
        this.core = null;
        await core.destroy().catch(() => {});
      }
    }
    if (this.phase !== "loading") return;

    this.host = host;
    host.attach();
    core.setVolume?.(this.deps.volume());
    this.offs.push(this.deps.onVolume((v) => core.setVolume?.(v)));
    this.offs.push(this.deps.watchConsole(({ lidOpen }) => host.setLid(!lidOpen)));
    if (typeof document !== "undefined") {
      const vis = () => (document.hidden ? this.background() : this.foreground());
      const hide = () => void this.flush();
      document.addEventListener("visibilitychange", vis);
      window.addEventListener("pagehide", hide);
      this.offs.push(() => document.removeEventListener("visibilitychange", vis));
      this.offs.push(() => window.removeEventListener("pagehide", hide));
    }
    this.savePoll = setInterval(() => this.pollSave(), SAVE_POLL_MS);
    this.phase = "running";
    core.start();
    if (typeof document !== "undefined" && document.hidden) this.background();
  }

  // ---- saves ----------------------------------------------------------------

  private pollSave() {
    const core = this.core;
    if (!core || this.phase !== "running") return;
    // After a failed write, keep retrying the latest save until it lands.
    if (!this.saveReadForExport && !core.saveDirty() && !this.saveError) return;
    this.saveReadForExport = false;
    const data = core.readSave();
    if (data) this.persist(data);
  }

  private persist(data: Uint8Array) {
    if (this.lastSaved && sameBytes(this.lastSaved, data)) return;
    const copy = data.slice();
    this.lastSaved = copy;
    const gameId = this.card!.gameId;
    this.writing = this.writing
      .then(async () => {
        const lib = await this.deps.library();
        await lib.writeSave(gameId, copy);
        this.saveError = null;
        this.deps.onSaveStatus?.(null);
      })
      .catch((e) => {
        // Forget what was written so the next poll or flush retries.
        this.lastSaved = null;
        this.saveError = saveErrorMessage(e);
        console.warn("[game] save failed:", e);
        this.deps.onSaveStatus?.(this.saveError);
      });
  }

  /** Read the newest save from the core and wait until it is durable. */
  async flush(): Promise<void> {
    if (this.closing) return this.closing;
    const data = this.core && this.host ? await this.readCoreSave(this.core) : null;
    // Shutdown takes its own snapshot after pausing the core.
    if (this.closing) return this.closing;
    if (data) this.persist(data);
    await this.writing;
  }

  async snapshotSave(gameId: string) {
    if (this.phase !== "running" || this.card?.gameId !== gameId || !this.core) return null;
    const data = await this.readCoreSave(this.core);
    // Reading the snapshot may consume the core's dirty flag.
    if (data) this.saveReadForExport = true;
    return data;
  }

  private async readCoreSave(core: EmulatorCore) {
    try {
      if (core.flushSave) return await withTimeout(core.flushSave(), FLUSH_TIMEOUT_MS);
    } catch {
      // An unresponsive core can still have a mirrored save.
    }
    try { return core.readSave(); } catch { return null; }
  }

  // ---- lifecycle --------------------------------------------------------------

  private background() {
    if (this.phase !== "running" || this.paused) return;
    this.paused = true;
    this.core?.pause();
    this.host?.release();
    void this.flush();
  }

  private foreground() {
    if (this.phase !== "running" || !this.paused) return;
    this.paused = false;
    this.core?.resume();
  }

  private crashed(e: Error) {
    if (this.phase === "stopped" || this.phase === "error") return;
    console.error("[game] core crashed:", e);
    // Whatever the game saved last is already mirrored; persist it.
    void this.flush();
    this.fail(["An error has occurred.", "", "Hold down the POWER Button", "to turn the system off."],
      "The game stopped responding. Your last save is kept.");
  }

  private fail(lines: string[], detail?: string) {
    if (this.phase === "stopped") return;
    this.phase = "error";
    this.message = { lines, detail };
    this.dirtyScreens = true;
    this.host?.detach();
    this.ctx.sound("error");
  }

  /** Flush the save and tear the core down. Idempotent. */
  private shutdown(): Promise<void> {
    if (this.closing) return this.closing;
    this.phase = "stopped";
    const { core, host, card } = this;
    const closing = (async () => {
      if (this.savePoll) clearInterval(this.savePoll);
      this.savePoll = null;
      for (const off of this.offs.splice(0)) off();
      host?.detach();
      if (core && host) {
        core.pause();
        const data = await this.readCoreSave(core);
        if (data) this.persist(data);
        await this.writing;
      }
      await this.initializing?.catch(() => {});
      this.core = null;
      this.host = null;
      await core?.destroy().catch(() => {});
    })();
    this.closing = closing;
    if (core && host && card) {
      pendingShutdowns.set(card.gameId, closing);
      const clear = () => {
        if (pendingShutdowns.get(card.gameId) === closing) pendingShutdowns.delete(card.gameId);
      };
      void closing.then(clear, clear);
    }
    return closing;
  }

  /** Done once the save is durable and the core destroyed (tests). */
  get closed() {
    return this.closing ?? Promise.resolve();
  }

  stop() {
    void this.shutdown();
  }

  async cartridgeRemoved() {
    await this.shutdown();
  }

  // ---- App ------------------------------------------------------------------

  frame(_dt: number, now: number) {
    if (this.phase === "running") return this.host?.consumeChanged() ?? false;
    if (this.phase === "loading") {
      if (this.dirtyScreens) {
        this.dirtyScreens = false;
        this.ctx.screens.top.clear("#fff");
        this.ctx.screens.bottom.clear("#fff");
        return true;
      }
      // A slow start (first download of the core) gets a quiet hint.
      if (!this.loadingShown && now - this.loadingSince > 800) {
        this.loadingShown = true;
        const t = "Loading…";
        drawText(this.ctx.screens.bottom.ctx, t, Math.round((SCREEN_W - measure(t)) / 2), 90, "#999");
        return true;
      }
      return false;
    }
    if (this.phase === "error" && this.dirtyScreens && this.message) {
      this.dirtyScreens = false;
      const { top, bottom } = this.ctx.screens;
      top.clear("#000");
      bottom.clear("#000");
      this.message.lines.forEach((l, i) => drawText(top.ctx, l, Math.round((SCREEN_W - measure(l)) / 2), 70 + i * 14, "#fff"));
      if (this.message.detail) {
        wrap(this.message.detail, SCREEN_W - 24).forEach((l, i) => drawText(bottom.ctx, l, 12, 70 + i * 14, "#aaa"));
      }
      return true;
    }
    return false;
  }

  touch(e: TouchEvent) {
    if (this.phase === "running" && !this.paused && this.card?.platform !== "gba") this.host?.touchEvent(e);
  }

  cancelTouch() {
    this.host?.cancelTouch();
  }

  button(b: Button, down: boolean) {
    if (this.phase !== "running") return;
    // Releases always pass so nothing stays held.
    if (down && this.paused) return;
    this.host?.button(b, down);
  }

  /** Dev/test introspection. */
  get state() {
    return { phase: this.phase, paused: this.paused, card: this.card, message: this.message, saveError: this.saveError };
  }
}

function saveErrorMessage(e: unknown) {
  const name = (e as { name?: string })?.name ?? "";
  if ((e as { code?: string })?.code === "quota") return "This device is out of storage space.";
  const msg = e instanceof Error ? e.message : String(e);
  if (name === "QuotaExceededError" || /quota/i.test(msg)) return "This device is out of storage space.";
  return msg || "The browser refused to store it.";
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function wrap(text: string, width: number) {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) > width && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}
