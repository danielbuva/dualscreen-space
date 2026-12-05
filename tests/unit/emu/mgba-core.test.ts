import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PcCore, type PcFactory } from "../../../client/src/emu/abi";
import { ADVANCE_FPS } from "../../../client/src/emu/mgba";
import { CoreRunner, FRAME_BYTES } from "../../../client/src/emu/runner";
import { DS_H, DS_W, KEY } from "../../../client/src/emu/types";
import { advanceTestRom } from "../../fixtures/advance";

const directory = fileURLToPath(new URL("../../../client/public/cores/mgba/", import.meta.url));

async function makeCore() {
  const { default: factory } = await import(/* @vite-ignore */ `${directory}mgba.mjs`) as { default: PcFactory };
  return new PcCore(await factory({ locateFile: (file: string) => directory + file, print: () => {}, printErr: () => {} }));
}

describe("Advance core", () => {
  it("boots without BIOS, routes pixels and audio, supports shoulder buttons and restores battery RAM", async () => {
    const core = await makeCore();
    const frame = new Uint8ClampedArray(FRAME_BYTES);
    let hasTone = false;
    const runner = new CoreRunner(core, {
      acquire: () => frame,
      frame: () => {},
      audio: (samples, rate) => {
        expect(rate).toBe(32768);
        if (samples.some((sample) => Math.abs(sample) > 0.01)) hasTone = true;
      },
    }, ADVANCE_FPS);
    const pixel = (x: number, y: number) => Array.from(frame.subarray((y * DS_W + x) * 4, (y * DS_W + x) * 4 + 4));
    const input = (keys: number) => runner.setInput({ keys, touch: { down: true, x: 8, y: 16 } }, 0);
    const rom = advanceTestRom();
    core.load(rom);
    runner.step(4);
    const panel = pixel(52, DS_H + 80);
    expect(panel).toEqual([214, 235, 220, 255]);
    expect(pixel(0, 0)).toEqual([22, 24, 32, 255]);
    expect(hasTone).toBe(true);

    input(KEY.L);
    runner.step(4);
    expect(pixel(8, 16)).toEqual([255, 0, 0, 255]);
    expect(core.takeSaveDirty()).toBe(true);
    expect(core.readSave()?.[0]).toBe(31);

    input(KEY.R);
    runner.step(4);
    expect(pixel(8, 16)).toEqual([0, 57, 0, 255]);
    expect(core.takeSaveDirty()).toBe(true);
    const save = core.readSave();
    expect(save?.[0]).toBe(224);
    expect(pixel(52, DS_H + 80)).toEqual(panel);
    core.unload();

    const fresh = await makeCore();
    fresh.load(rom, save);
    for (let i = 0; i < 4; i++) fresh.runFrame(true);
    fresh.readFrame(frame);
    expect(pixel(8, 16)).toEqual([0, 57, 0, 255]);
    expect(fresh.takeSaveDirty()).toBe(false);
    fresh.unload();
  });
});
