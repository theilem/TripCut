#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
export PATH="$root/.toolchain/bin:$PATH"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/tripcut-tests.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT

# Keep compiled CommonJS files away from Vite's TypeScript import resolution.
cd "$root"
ln -s "$root/node_modules" "$tmp/node_modules"
if [[ $# -eq 1 ]]; then
    git archive "$1" web tests tsconfig.json '*.py' '*.swift' | tar -xf - -C "$tmp"
    cd "$tmp"
else
    cp -R tests "$tmp/"
fi
node "$root/node_modules/typescript/bin/tsc" --noEmit false --module commonjs \
    --esModuleInterop --moduleResolution node --outDir "$tmp/build"
node --test "$tmp"/tests/*.test.cjs
python3 -B tests/video_orientation.py
python3 -B tests/photo_motion.py
python3 -B tests/terrain.py
python3 -B tests/hdr_video.py
python3 -B tests/render_job.py
python3 -B tests/music_mix.py
python3 -B tests/linked_photos.py
python3 -B tests/photos_album.py
python3 -B tests/recovery.py
