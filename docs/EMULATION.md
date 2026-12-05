# Advance cartridge emulation

Choose **DualScreen** or **DualScreen Lite**. Open **Games**, import a `.gba` file you have permission to use, and insert its cartridge. If the file picker filters it out, select **All Files** where available. In 3D, use **Insert** or move the cartridge into the lower opening on the front of the console. Power on and select the cartridge on the system menu. In flat view, the **Insert** button seats the cartridge directly. Camera models show a message directing you to a model with a lower slot.

The game runs at its original rate of about 59.73 frames per second. Its 240 × 160 image is centered on the top screen at native resolution. The bottom screen shows an Advance panel. Use the directional pad, A/B, Start/Select, and L/R. The game uses button input.

Battery saves use the existing local library. The game loads its save when launched and flushes changes when you eject the cartridge or power off. Use **Export save** in the cartridge menu to copy the `.sav` file. The core uses mGBA's built-in high-level boot routines.

The mGBA module and WASM load when an Advance game starts. Together they measure 134 KiB Brotli and 169 KiB gzip in the production build. The worker shares the other emulator's frame pacing, audio output, and save hand-off. The first Advance launch needs access to the core assets. The installed offline package continues to prepare its existing dual-screen core.

## Build and verify

The repository includes the generated core. To reproduce it, activate Emscripten SDK 5.0.4, install CMake, and run `scripts/cores/mgba/build.sh`. The served [source notice](../client/public/cores/mgba/SOURCE.md) records the upstream revision, frontend, and hashes. The original smoke-test program in `tests/fixtures/advance.ts` is generated in memory for tests.
