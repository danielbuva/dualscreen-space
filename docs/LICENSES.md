# Licences and asset boundaries

## This project
- All console geometry, pixel glyphs, UI sprites, charms, stickers, cartridge models and sound effects are original and generated in code.
- DualScreen Space is licensed under [GPL-3.0-or-later](../LICENSE). The [DualScreen Space repository](https://github.com/danielbuva/dualscreen-space) contains the application source and melonDS build recipe. The app links to its [licences and attribution page](../client/public/licenses/index.html).

## Runtime dependencies
| Package | Version | Licence |
| --- | --- | --- |
| three | 0.181.2 | MIT |
| react, react-dom | 19.3.1 | MIT |
| @react-three/fiber | 9.8.2 | MIT |
| @react-three/drei | 10.7.9 | MIT |
| zustand | 5.1.0 | MIT |
| ws (server) | 8.23.1 | MIT |
| flipnote.js (only `flipnote.js/PpmParser`, bundled in a lazy chunk that loads only when a connected community's animation plays) | 6.3.1 | [MIT](../client/public/licenses/flipnote.js.txt) |
| uqr | 0.1.3 | [MIT, with Project Nayuki and Anthony Fu notices](../client/public/licenses/uqr-LICENSE.txt) |

## Emulator core
| Component | Where | Licence | Notes |
| --- | --- | --- | --- |
| melonDS (upstream commit `ff97252`), WebAssembly build with our frontend `scripts/cores/melonds/frontend/dualscreen_melonds.cpp` (GPL-3.0-or-later, no changes to melonDS itself) | `client/public/cores/melonds/` — fetched only when a game starts | GPL-3.0-or-later | `COPYING`, `THIRD-PARTY-NOTICES.txt` (teakra MIT, FreeBIOS BSD-2-Clause, blip_buf LGPL-2.1+, FatFs, xxHash BSD-2-Clause, tiny-AES-c Unlicense, SHA-1 public domain) and `SOURCE.md` (exact source, reproducible Docker build, hashes, written offer) ship next to the binary |
| mGBA (upstream commit `c034660`), WebAssembly build with the DualScreen Space frontend in `scripts/cores/mgba/` | `client/public/cores/mgba/` — fetched when an Advance game starts | MPL-2.0 upstream, GPL-3.0-or-later frontend | [`COPYING`](../client/public/cores/mgba/COPYING), [`THIRD-PARTY-NOTICES.txt`](../client/public/cores/mgba/THIRD-PARTY-NOTICES.txt), and [`SOURCE.md`](../client/public/cores/mgba/SOURCE.md) ship with the core. |

The [distribution check](../scripts/check-dist.mjs) requires the three notices whenever the build ships melonDS. It compares all shipped modules, binaries and decoded Brotli and gzip variants with the SHA-256 entries in `SOURCE.md`.

Benchmark-only builds (never shipped, gitignored output): EmulatorJS's forks of
DeSmuME 2015 and DeSmuME (GPL-2.0-or-later) and melonDS 0.9.3 libretro
(GPL-3.0-or-later), pinned in `scripts/cores/libretro/Dockerfile`.

Requirements we follow for any GPL core compiled to WebAssembly:
- Ship its licence text next to the served core files.
- Record the exact upstream commit and our build scripts (`scripts/cores/<core>/`) so the corresponding source can be provided; link to it from the app's about/credits.
- Note any modifications we make.
- Compiling to WebAssembly does not change these obligations.

## Things the app never ships
- Commercial game ROMs, proprietary BIOS or firmware, commercial artwork, extracted console assets, or links to unauthorized downloads.
- Users import their own game files and (if a core needs them) BIOS/firmware locally; these stay in their browser's storage.
- Test ROMs under `tests/fixtures/` are our own homebrew (or clearly licensed homebrew, recorded below) and are excluded from production builds.

## Test fixtures
| Fixture | Source | Licence |
| --- | --- | --- |
| `tests/fixtures/roms/dist/dual-screen-input.nds`, `stress-3d.nds` | our own, `tests/fixtures/roms/src/` (built with BlocksDS v1.25.0 in Docker) | zlib; statically linked BlocksDS libnds/crt0/ARM7 core are zlib, MIT and CC0-1.0 |

DualScreen Space is independently developed. Unofficial. Not affiliated with or endorsed by Nintendo.
