import { createGameApp, GameApp, hostModule } from "../game";
import { getLibrary, type DownloadedTitle } from "../../library";
import { useLibrary } from "../../library/useLibrary";
import { system } from "../../os/System";
import { getVolume, onVolume } from "../../os/sound";
import type { App } from "../../os/types";
import { registerLazyRoute } from "../../os/lazyRoute";

/** Keep the normal game route for the renderer, save status and backup restore guard. */
export function registerShopRoutes() {
  if (system.hasApp("shop")) return;
  registerLazyRoute("shop", (model) => import("./ShopApp").then(({ ShopApp }) => new ShopApp(model)), {
    name: "Shop", title: "DualScreen Shop", top: "#e7f7f0", bottom: "#f5fcf7", ink: "#174f4c", edge: "#649c8e",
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
    createCore: () => {
      void hostModule().catch(() => {});
      return import("../../emu/melonds").then((m) => m.createMelonDS());
    },
    createHost: (core, ctx) => hostModule().then((m) => new m.GameHost(core, ctx.screens)),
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
