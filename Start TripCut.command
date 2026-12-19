#!/bin/bash
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if [[ ! -x Media || Media.swift -nt Media ]]; then
    echo "Building TripCut’s photo and map helper…" >&2
    build=$(mktemp -d "${TMPDIR:-/tmp}/TripCutBuild.XXXXXXXX")
    trap 'rm -f "$build/Media"; rmdir "$build"' EXIT
    swiftc Media.swift -o "$build/Media"
    mv "$build/Media" ./Media
    rmdir "$build"
    trap - EXIT
fi
exec /usr/bin/python3 -B server.py
