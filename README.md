# TripCut

A local macOS trip video editor with photo motion, video trimming, animated routes and a capture timeline.

## First launch

Install the Xcode Command Line Tools, Python 3 and FFmpeg (including ffprobe). Double-click **Start TripCut.command** and keep its Terminal window open while editing. Bookmark [TripCut](http://127.0.0.1:8747/) in Safari.

The launcher compiles `Media.swift` on first use and after source changes. The first launch can take a little longer. The generated `Media` executable stays local.

## How it works

- `index.html` contains the browser editor, live preview, map animation and timeline.
- `server.py` runs the local HTTP server and uses FFmpeg for video processing and MP4 export.
- `projects.py` saves project settings, media and undo history.
- `Media.swift` uses macOS ImageIO to read photo timestamps and GPS coordinates and create oriented JPEG previews. MapKit supplies Apple Maps snapshots for the editor and export.

## Media and privacy

Drag in photos and videos from Finder or Photos. Export unmodified originals from Photos to preserve capture times and GPS. Apple Maps uses online map imagery. Choose Offline route to display the route without fetching map backgrounds.

TripCut autosaves edits and media under `Projects/`. This folder is excluded from Git. Back it up separately to preserve your trips.
