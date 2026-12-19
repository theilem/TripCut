# TripCut

A local macOS trip video editor with photo motion, video trimming, animated routes and a capture timeline.

## First launch

Install the Xcode Command Line Tools, Python 3 and FFmpeg (including ffprobe). From the repository directory, build the native helper and start the editor.

```sh
swiftc Media.swift -o Media
./"Start TripCut.command"
```

Open [TripCut](http://127.0.0.1:8747/) in Safari. Keep the launcher window open while editing. For later launches, double-click **Start TripCut.command**. Rebuild the helper after changes to Media.swift.

## Media and privacy

Drag in photos and videos from Finder or Photos. Export unmodified originals from Photos to preserve capture times and GPS. Apple Maps uses online map imagery. Choose Offline route to display the route without fetching map backgrounds.

TripCut autosaves edits and media under `Projects/`. This folder is excluded from Git. Back it up separately to preserve your trips.
