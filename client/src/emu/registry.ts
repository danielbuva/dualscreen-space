/**
 * Cores known to the app and to the benchmark lab. melonDS and mGBA ship in
 * client/public; the others are benchmark-only builds served in development
 * from scripts/emu-bench/.cores (never part of client/dist).
 */
import { PRODUCT_NAME } from "../brand";
import { WasmCore, type WasmCoreConfig } from "./WasmCore";
import { createMelonDS } from "./melonds";
import { createMgba } from "./mgba";

export interface CoreInfo {
  id: string;
  label: string;
  licence: string;
  shipped: boolean;
}

export const CORES: CoreInfo[] = [
  { id: "melonds", label: `melonDS (upstream, ${PRODUCT_NAME} frontend)`, licence: "GPL-3.0-or-later", shipped: true },
  { id: "melonds-simd", label: "melonDS (upstream, wasm SIMD)", licence: "GPL-3.0-or-later", shipped: true },
  { id: "mgba", label: "mGBA (Advance cartridges)", licence: "MPL-2.0", shipped: true },
  { id: "melonds-libretro", label: "melonDS 0.9.3 libretro (EmulatorJS fork)", licence: "GPL-3.0-or-later", shipped: false },
  { id: "desmume2015", label: "DeSmuME 0.9.11 libretro 'desmume2015' (EmulatorJS fork)", licence: "GPL-2.0-or-later", shipped: false },
  { id: "desmume", label: "DeSmuME libretro (EmulatorJS fork)", licence: "GPL-2.0-or-later", shipped: false },
];

/** Defaults that make libretro cores behave like a bare DS (touch = stylus). */
const LIBRETRO_DEFAULTS: Record<string, string> = {
  desmume_pointer_type: "touch",
  desmume_num_cores: "1",
  desmume_frameskip: "0",
  melonds_touch_mode: "Touch",
  melonds_threaded_renderer: "disabled",
  melonds_boot_directly: "enabled",
};

export function createCore(id: string, cfg: Partial<WasmCoreConfig> = {}): WasmCore {
  switch (id) {
    case "melonds":
      return createMelonDS({ simd: false, ...cfg });
    case "melonds-simd":
      return createMelonDS({ simd: true, ...cfg });
    case "mgba":
      return createMgba(cfg);
    case "melonds-libretro":
    case "desmume2015":
    case "desmume": {
      if (!import.meta.env.DEV) throw new Error(`${id} is a benchmark-only core`);
      const info = CORES.find((c) => c.id === id)!;
      return new WasmCore({
        name: info.label,
        version: "bench",
        url: `/__bench-cores/${id}/${id}.mjs`,
        ...cfg,
        options: { ...LIBRETRO_DEFAULTS, ...cfg.options },
      });
    }
    default:
      throw new Error(`unknown core ${id}`);
  }
}
