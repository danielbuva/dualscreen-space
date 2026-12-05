// SPDX-License-Identifier: GPL-3.0-or-later
#include <emscripten.h>
#include <mgba/core/config.h>
#include <mgba/core/core.h>
#include <mgba/internal/gba/gba.h>
#include <mgba-util/audio-buffer.h>
#include <mgba-util/vfs.h>
#include <stdlib.h>

#define EXPORT EMSCRIPTEN_KEEPALIVE

enum { WIDTH = 256, HEIGHT = 192, ADVANCE_WIDTH = 240, ADVANCE_HEIGHT = 160 };
static struct mCore* core;
static mColor video[ADVANCE_WIDTH * ADVANCE_HEIGHT];
static uint32_t frame[WIDTH * HEIGHT * 2];
static void* save_snapshot;
static int save_size;
static bool save_dirty;

static void rect(int x, int y, int w, int h, uint32_t color) {
  for (int row = y; row < y + h; ++row) {
    for (int col = x; col < x + w; ++col) frame[row * WIDTH + col] = color;
  }
}

// Draw the stationary panel once with original pixel lettering.
static void paint_panel(void) {
  static const uint8_t word[][7] = {
    {14, 17, 17, 31, 17, 17, 17}, {30, 17, 17, 17, 17, 17, 30},
    {17, 17, 17, 17, 17, 10, 4}, {14, 17, 17, 31, 17, 17, 17},
    {17, 25, 21, 19, 17, 17, 17}, {14, 17, 16, 16, 16, 17, 14},
    {31, 16, 16, 30, 16, 16, 31},
  };
  rect(0, 0, WIDTH, HEIGHT, 0xff201816);
  rect(0, HEIGHT, WIDTH, HEIGHT, 0xff352c24);
  rect(24, HEIGHT + 59, 208, 74, 0xff685446);
  rect(26, HEIGHT + 61, 204, 70, 0xff48392f);
  rect(60, HEIGHT + 117, 136, 2, 0xffaa9365);
  for (int i = 0; i < 7; ++i) {
    for (int y = 0; y < 7; ++y) {
      for (int x = 0; x < 5; ++x) {
        if (word[i][y] & (16 >> x)) rect(46 + i * 24 + x * 4, HEIGHT + 79 + y * 4, 4, 4, 0xffdcebd6);
      }
    }
  }
}

EXPORT int pc_init(int sample_rate) {
  (void) sample_rate;
  paint_panel();
  return 0;
}

EXPORT void* pc_malloc(size_t size) { return malloc(size); }
EXPORT void pc_free(void* data) { free(data); }

EXPORT int pc_set_bios(void* arm9, int arm9_size, void* arm7, int arm7_size, void* firmware, int firmware_size) {
  (void) arm9; (void) arm9_size; (void) arm7; (void) arm7_size; (void) firmware; (void) firmware_size;
  return 0;
}

EXPORT void pc_unload(void) {
  if (core) {
    mCoreConfigDeinit(&core->config);
    core->deinit(core);
    core = NULL;
  }
  free(save_snapshot);
  save_snapshot = NULL;
  save_size = 0;
  save_dirty = false;
}

EXPORT int pc_load_rom(const void* rom, int length, const void* save, int saved_length) {
  pc_unload();
  if (!rom || length <= 0) return 1;

  core = mCoreCreate(mPLATFORM_GBA);
  if (!core) return 1;
  mCoreInitConfig(core, NULL);
  if (!core->init(core)) {
    mCoreConfigDeinit(&core->config);
    free(core);
    core = NULL;
    return 1;
  }
  const struct mCoreOptions defaults = { .useBios = false, .skipBios = true, .volume = 0x100 };
  mCoreConfigLoadDefaults(&core->config, &defaults);
  mCoreLoadConfig(core);
  core->setVideoBuffer(core, video, ADVANCE_WIDTH);
  core->setAudioBufferSize(core, 4096);

  struct VFile* cart = VFileMemChunk(rom, length);
  if (!cart || !core->loadROM(core, cart)) {
    if (cart) cart->close(cart);
    pc_unload();
    return 1;
  }
  // Mount the bytes before reset. Save type detection can happen on the game's first access.
  struct VFile* battery = VFileMemChunk(save, saved_length);
  if (!battery || !core->loadSave(core, battery)) {
    if (battery) battery->close(battery);
    pc_unload();
    return 2;
  }
  core->reset(core);
  return 0;
}

EXPORT int pc_run_frame(int draw) {
  if (!core) return 1;
  core->runFrame(core);
  const struct GBA* gba = core->board;
  save_dirty |= gba->memory.savedata.dirty != 0;
  if (draw) {
    for (int y = 0; y < ADVANCE_HEIGHT; ++y) {
      uint32_t* row = &frame[(y + (HEIGHT - ADVANCE_HEIGHT) / 2) * WIDTH + (WIDTH - ADVANCE_WIDTH) / 2];
      for (int x = 0; x < ADVANCE_WIDTH; ++x) row[x] = video[y * ADVANCE_WIDTH + x] | 0xff000000;
    }
  }
  return 0;
}

EXPORT const void* pc_framebuffer(void) { return frame; }

EXPORT int pc_sample_rate(void) { return core ? core->audioSampleRate(core) : 32768; }

EXPORT int pc_audio(int16_t* out, int max) {
  return core ? mAudioBufferRead(core->getAudioBuffer(core), out, max) : 0;
}

EXPORT void pc_set_input(int keys, int touching, int x, int y, int lid) {
  (void) touching; (void) x; (void) y; (void) lid;
  if (core) core->setKeys(core, keys & 0x3ff);
}

EXPORT const void* pc_save_ptr(void) {
  free(save_snapshot);
  save_snapshot = NULL;
  save_size = core ? core->savedataClone(core, &save_snapshot) : 0;
  return save_snapshot;
}

EXPORT int pc_save_size(void) { return save_size; }
EXPORT int pc_save_dirty(void) { return save_dirty; }
EXPORT int pc_save_take_dirty(void) {
  bool dirty = save_dirty;
  save_dirty = false;
  return dirty;
}
