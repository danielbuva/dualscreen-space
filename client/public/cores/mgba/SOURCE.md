# mGBA WebAssembly core

`mgba.mjs` and `mgba.wasm` contain mGBA by Jeffrey Pfau and contributors under [MPL-2.0](COPYING). The included high-level boot routines are mGBA source code. The DualScreen Space frontend is licensed under GPL-3.0-or-later.

- [Exact upstream source at `c034660f007c543233f1cadeb0ca13c71afd8f41`](https://github.com/mgba-emu/mgba/tree/c034660f007c543233f1cadeb0ca13c71afd8f41). The build uses upstream source without patches.
- [DualScreen Space source repository](https://github.com/danielbuva/dualscreen-space). The frontend and build recipe are in `scripts/cores/mgba/`.
- [Third-party notices](THIRD-PARTY-NOTICES.txt).

Activate Emscripten SDK 5.0.4 with CMake on `PATH` and run `scripts/cores/mgba/build.sh`. The script checks the upstream source archive against its pinned SHA-256 and builds the module, Wasm binary, and licence in `client/public/cores/mgba/`. Set `OUT_DIR` to place the build in another directory.

```text
e1b49661a32d0172837264b8798cb6b3801639b34576507fc08115f23487e402  mgba.mjs
00c3c5754244c0ed5381ba0bbdbdae37924c327627f69053783ef2f704594442  mgba.wasm
```
