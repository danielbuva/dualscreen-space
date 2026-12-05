import { createGameApp, GameApp } from "../game";
import { getLibrary, type DownloadedTitle } from "../../library";
import { useLibrary } from "../../library/useLibrary";
import { system } from "../../os/System";
import { getVolume, onVolume } from "../../os/sound";
import { ScreenChange, type App } from "../../os/types";
import { drawText } from "../../screens/font";
import { panel } from "../../os/ui/draw";
import { inRect } from "../../os/ui/nav";

const BACK = { x: 12, y: 158, w: 56, h: 24 };

/** Keep the normal game route for the renderer, save status and backup restore guard. */
export function registerShopRoutes() {
  if (system.hasApp("shop")) return;
  system.register("shop", (model) => {
    let app: App | undefined;
    let stopped = false;
    let failed = false;
    let dirty = true;
    let pressed = false;
    return {
      id: "shop",
      start(ctx) {
        void import("./ShopApp").then(({ ShopApp }) => {
          if (stopped) return;
          app = new ShopApp(model);
          app.start(ctx);
        }, () => { failed = true; dirty = true; });
      },
      stop() { stopped = true; app?.stop(); },
      setModel(next) { model = next; app?.setModel?.(next); },
      frame(dt, now) {
        if (app) return app.frame(dt, now);
        if (!dirty) return false;
        dirty = false;
        drawLoading(failed);
        return ScreenChange.Both;
      },
      touch(e) {
        if (app) return app.touch(e);
        const inside = inRect(BACK, e.x, e.y);
        if (e.phase === "down") pressed = inside;
        else if (e.phase === "up" && pressed && inside) system.transition("menu");
        else if (e.phase === "cancel" || !inside) pressed = false;
      },
      cancelTouch() { pressed = false; app?.cancelTouch?.(); },
      button(b, down) {
        if (app) app.button(b, down);
        else if (down && b === "B") system.transition("menu");
      },
    };
  });
  system.register("game", () => {
    const title = pending?.title;
    pending = undefined;
    return title ? createDownloadedGame(title) : createGameApp();
  });
  system.subscribe(() => {
    if (system.activeAppId !== "menu") pending = undefined;
  });
}

function drawLoading(failed: boolean) {
  const { top, bottom } = system.screens;
  top.clear("#e7f7f0");
  bottom.clear("#f5fcf7");
  drawText(top.ctx, "DualScreen Shop", 16, 18, "#174f4c");
  drawText(bottom.ctx, failed ? "Shop couldn't load. Try again." : "Opening Shop…", 16, 84, "#174f4c");
  panel(bottom.ctx, BACK.x, BACK.y, BACK.w, BACK.h, 6, "#ffffff", "#649c8e");
  drawText(bottom.ctx, "Back", BACK.x + 16, BACK.y + 5, "#174f4c");
}

let pending: { owner: App; title: DownloadedTitle } | undefined;

export function prepareDownloadedLaunch(owner: App, title?: DownloadedTitle) {
  pending = title ? { owner, title } : undefined;
}

export function cancelDownloadedLaunch(owner: App) {
  if (pending?.owner === owner) pending = undefined;
}

function createDownloadedGame(title: DownloadedTitle): App & Pick<GameApp, "flush" | "state"> {
  const game = new GameApp({
    // The emulator uses this record for its label and game/save identity only.
    cartridge: () => ({ cartridgeId: title.gameId, gameId: title.gameId, label: title.label }),
    library: async () => getLibrary(),
    createCore: () => import("../../emu/melonds").then((m) => m.createMelonDS()),
    createHost: (core, ctx) => import("../../emu/GameHost").then((m) => new m.GameHost(core, ctx.screens)),
    watchConsole(fn) {
      let lidOpen = system.lidOpen;
      fn({ lidOpen });
      return system.subscribe(() => {
        if (system.lidOpen === lidOpen) return;
        lidOpen = system.lidOpen;
        fn({ lidOpen });
      });
    },
    volume: getVolume,
    onVolume,
    onSaveStatus: (error) => useLibrary.setState({ saveError: error }),
  });
  // Expose the game lifecycle without subscribing this game to cartridge removal.
  return {
    id: game.id,
    start: (ctx) => game.start(ctx),
    stop: () => game.stop(),
    frame: (dt, now) => game.frame(dt, now),
    touch: (event) => game.touch(event),
    cancelTouch: () => game.cancelTouch(),
    button: (button, down) => game.button(button, down),
    flush: () => game.flush(),
    get state() { return game.state; },
  };
}
