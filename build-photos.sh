#!/bin/bash
set -e
cd "$(dirname "$0")"
app="$HOME/Library/Application Support/TripCut/TripCut Photos.app"
bin="$app/Contents/MacOS/TripCutPhotos"
if [[ ! -x "$bin" || PhotosBrowser.swift -nt "$bin" || PhotosLookup.swift -nt "$bin" || PhotosLookup.plist -nt "$bin" || "$0" -nt "$bin" ]]; then
    echo "Building TripCut’s Live Photo helper…" >&2
    mkdir -p "$app/Contents/MacOS"
    cp PhotosLookup.plist "$app/Contents/Info.plist"
    swiftc -target "$(uname -m)-apple-macosx13.0" PhotosLookup.swift PhotosBrowser.swift -o "$bin"
    codesign --force --sign - "$app"
fi
