import { system } from "../../os/System";
import { getVolume, onVolume } from "../../os/sound";
import { GameApp } from "./GameApp";
import { pendingShutdowns } from "./shutdowns";
import { getLibrary } from "../../library";
import { useLibrary } from "../../library/useLibrary";

/**
 * The production wiring for GameApp. The emulator (GameHost, core glue and
 * its WASM) is a dynamic import: it is only fetched when a game is launched.
 */
export function createGameApp() {
  return new GameApp({
    cartridge: () => {
      const card = system.cartridge;
      if (!card) return null;
      const record = useLibrary.getState().cartridges.find(({ id }) => id === card.cartridgeId);
      return { ...card, platform: record?.platform };
    },
    library: async () => getLibrary(),
    createCore: (platform) => platform === "gba"
      ? import("../../emu/mgba").then((m) => m.createMgba())
      : import("../../emu/melonds").then((m) => m.createMelonDS()),
    createHost: (core, ctx) => import("../../emu/GameHost").then((m) => new m.GameHost(core, ctx.screens)),
    watchConsole: (fn) => {
      let lid = system.lidOpen;
      fn({ lidOpen: lid });
      return system.subscribe(() => {
        if (system.lidOpen === lid) return;
        lid = system.lidOpen;
        fn({ lidOpen: lid });
      });
    },
    volume: getVolume,
    onVolume,
    onSaveStatus: (error) => useLibrary.setState({ saveError: error }),
  });
}

export async function exportGameSave(gameId: string): Promise<Blob | null> {
  const app = system.activeApp;
  const data = app instanceof GameApp ? await app.snapshotSave(gameId) : null;
  // A game that was just powered off or ejected may still be committing its final save.
  if (!data) await pendingShutdowns.get(gameId)?.catch(() => {});
  return data ? new Blob([new Uint8Array(data)], { type: "application/octet-stream" }) : getLibrary().exportSave(gameId);
}

export { GameApp };
