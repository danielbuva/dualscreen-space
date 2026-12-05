import { WasmCore, type WasmCoreConfig } from "../WasmCore";

export const MGBA_VERSION = "c034660";
export const ADVANCE_FPS = 16_777_216 / 280_896;

export function createMgba(cfg: Partial<WasmCoreConfig> = {}) {
  return new WasmCore({
    name: "mGBA",
    version: MGBA_VERSION,
    url: `${import.meta.env.BASE_URL}cores/mgba/mgba.mjs`,
    sampleRate: 32768,
    frameRate: ADVANCE_FPS,
    pauseOnLid: true,
    ...cfg,
  });
}
