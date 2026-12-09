import { system } from "../../os/System";
import { getVolume, onVolume } from "../../os/sound";
import { GameApp } from "./GameApp";
import { pendingShutdowns } from "./shutdowns";
import { getLibrary } from "../../library";
import { useLibrary } from "../../library/useLibrary";
import type { CartridgePlatform } from "../../library/types";

/**
 * The production wiring for GameApp. The emulator (GameHost, core glue and
 * its WASM) is a dynamic import: it is only fetched when a game is launched.
 */
function insertedCartridge() {
  const card = system.cartridge;
  if (!card) return null;
  const record = useLibrary.getState().cartridges.find(({ id }) => id === card.cartridgeId);
  return { ...card, platform: record?.platform };
}

// Name the factory only, so the bundler can still drop the modules' unused exports.
const coreModule = (platform: CartridgePlatform) => platform === "gba"
  ? import("../../emu/mgba").then((m) => m.createMgba)
  : import("../../emu/melonds").then((m) => m.createMelonDS);
export const hostModule = () => import("../../emu/GameHost");

/**
 * Fetch the emulator's code while the launch cover plays, so the game starts
 * on the frame the cover lifts instead of beginning its imports then. The
 * core's own WASM is still fetched only once the game app starts.
 */
export function warmGameLaunch(platform: CartridgePlatform = insertedCartridge()?.platform ?? "nds") {
  void coreModule(platform).catch(() => {});
  void hostModule().catch(() => {});
}

export function createGameApp() {
  return new GameApp({
    cartridge: insertedCartridge,
    library: async () => getLibrary(),
    createCore: (platform) => {
      // The renderer is needed as soon as the core is ready; fetch both together.
      void hostModule().catch(() => {});
      return platform === "gba"
        ? import("../../emu/mgba").then((m) => m.createMgba())
        : import("../../emu/melonds").then((m) => m.createMelonDS());
    },
    createHost: (core, ctx) => hostModule().then((m) => new m.GameHost(core, ctx.screens)),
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
