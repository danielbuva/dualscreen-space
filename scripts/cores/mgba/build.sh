#!/usr/bin/env bash
# With Emscripten SDK 5.0.4 activated, run this from any directory.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${OUT_DIR:-$here/../../../client/public/cores/mgba}"
commit=c034660f007c543233f1cadeb0ca13c71afd8f41
source_sha=0d7c9b0dddeed8d94dad99eb59823edc393081ffccff27117a37532209f8160a

version="$(emcc --version)"
if [[ "$version" != *" 5.0.4 "* ]]; then
  echo "Activate Emscripten SDK 5.0.4 before building this core." >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl --fail --silent --show-error --location "https://codeload.github.com/mgba-emu/mgba/tar.gz/$commit" -o "$tmp/source.tar.gz"
(cd "$tmp" && echo "$source_sha  source.tar.gz" | shasum -a 256 -c)
mkdir "$tmp/source"
tar -xzf "$tmp/source.tar.gz" -C "$tmp/source" --strip-components=1

emcmake cmake -G 'Unix Makefiles' -S "$tmp/source" -B "$tmp/build" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS="-D_GNU_SOURCE -DDISABLE_THREADING -flto -ffile-prefix-map=$tmp/source=/mgba" \
  -DM_CORE_GBA=ON -DM_CORE_GB=OFF -DBUILD_STATIC=ON -DBUILD_SHARED=OFF \
  -DDISABLE_FRONTENDS=ON -DDISABLE_DEPS=ON -DBUILD_GL=OFF -DBUILD_GLES2=OFF -DBUILD_GLES3=OFF \
  -DENABLE_DEBUGGERS=OFF -DENABLE_SCRIPTING=OFF -DUSE_LZMA=OFF -DUSE_LIBZIP=OFF -DUSE_MINIZIP=OFF \
  -DUSE_ELF=OFF -DUSE_FFMPEG=OFF
cmake --build "$tmp/build" --target mgba --parallel "${JOBS:-4}"

# mCore's struct layout depends on the library's feature defines. Mirror them for the frontend.
read -r -a defines <<< "$(sed -n 's/^C_DEFINES = //p' "$tmp/build/CMakeFiles/mgba.dir/flags.make")"
mkdir -p "$out"
emcc -O3 -flto -std=gnu11 -DNDEBUG -D_GNU_SOURCE -DDISABLE_THREADING "${defines[@]}" \
  -I"$tmp/source/include" -I"$tmp/build/include" \
  "$here/dualscreen_mgba.c" "$tmp/build/libmgba.a" --no-entry \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=67108864 -sMAXIMUM_MEMORY=268435456 -sSTACK_SIZE=1048576 \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16,HEAPU32 -o "$out/mgba.mjs"
sed 's/[[:blank:]]*$//' "$tmp/source/LICENSE" > "$out/COPYING"
chmod 644 "$out/mgba.wasm"
(cd "$out" && shasum -a 256 mgba.mjs mgba.wasm)
