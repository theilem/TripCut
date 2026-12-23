#!/bin/bash
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

# Prefer a local toolchain when provided, otherwise use the system Node installation.
export PATH="$PWD/.toolchain/bin:$PATH"
if ! command -v npm >/dev/null || ! command -v node >/dev/null; then
    echo "Install Node.js 24 LTS (including npm), then launch TripCut again." >&2
    exit 1
fi
if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then
    echo "Install FFmpeg 6 or newer (including ffprobe), then launch TripCut again." >&2
    exit 1
fi

if [[ ! -x node_modules/.bin/vite || ! -x node_modules/.bin/tsc || package-lock.json -nt node_modules/.package-lock.json ]]; then
    npm ci --no-audit --no-fund
fi
if [[ ! -s dist/index.html || ! -s dist/web/app.js || ! -s dist/web/index.css ]] ||
   [[ -n "$(find web index.html package.json package-lock.json tsconfig.json vite.config.js -type f -newer dist/index.html -print -quit)" ]]; then
    npm run build
fi

if [[ ! -x Media || Media.swift -nt Media ]]; then
    echo "Building TripCut’s photo and map helper…" >&2
    build=$(mktemp -d "${TMPDIR:-/tmp}/TripCutBuild.XXXXXXXX")
    trap 'rm -f "$build/Media"; rmdir "$build"' EXIT
    swiftc Media.swift -o "$build/Media"
    mv "$build/Media" ./Media
    rmdir "$build"
    trap - EXIT
fi
bash build-photos.sh
exec /usr/bin/python3 -B server.py
