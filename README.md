# TripCut

A local macOS trip video editor with photo motion, video trimming, animated routes and a capture timeline.

## First launch

Install the Xcode Command Line Tools, Python 3, Node.js 24 LTS with npm, and FFmpeg 6 or newer (including ffprobe). Double-click **Start TripCut.command** and keep its Terminal window open while editing. Bookmark [TripCut](http://127.0.0.1:8747/) in Safari.

The launcher installs locked web dependencies on first use and builds the editor when its sources change. It uses a project-local Node installation in `.toolchain/bin` if present. The launcher compiles `Media.swift` on first use and after source changes. The first launch can take a little longer. The generated `Media` executable stays local.

## How it works

- `index.html` defines the editor layout. Vite bundles the TypeScript modules and stylesheet into `dist/`. The Python server serves only the built page and its web assets alongside the session API.
- `web/app.ts` connects the controls before opening a project. `core.ts` holds shared editor state and local API helpers.
- `editor.ts`, `clips.ts` and `clip-settings.ts` manage media selection, clip controls and timing.
- `map.ts` draws routes and animates the camera. `snapshots.ts` loads and caches map imagery. `map-controls.ts` handles per-clip settings and gestures.
- `timeline.ts` draws both the editing timeline and the movie overlay.
- `preview.ts` manages playback controls, `live-preview.ts` plays clips directly and `render.ts` prepares rendered previews and exports.
- `projects.ts`, `history.ts` and `shortcuts.ts` handle autosaving, undo and redo, and keyboard navigation.
- `server.py` runs the local HTTP server and uses FFmpeg for video processing and MP4 export.
- `projects.py` saves project settings, media and undo history.
- `Media.swift` uses macOS ImageIO to read photo timestamps and GPS coordinates and create oriented JPEG previews. MapKit supplies Apple Maps snapshots for the editor and export.

## Development

Run `npm ci` after cloning. Use `npm run check` for strict type checking and `npm run build` for a checked production build. Launch TripCut normally, then use `npm run dev` in another terminal for watched builds and reload the bookmarked page after changes. The watcher writes to `dist/` so local media and project requests always go through the Python server. Run `npm test` before committing.

Shared data contracts live in `web/types.ts`. Build output, dependencies, and the optional local Node runtime are excluded from Git.

## Regression tests

Run `npm test` or `bash tests/run.sh` after installing dependencies. The shell command also works with a local Node installation in `.toolchain/bin`. The suite type-checks the editor, compiles into a temporary directory, runs Node’s built-in test runner, and uses Python and FFmpeg to check portrait and landscape framing in previews and exports.

Enable the pre-push check once per clone with `git config --local core.hooksPath .githooks`. Git runs the suite against the commit at the tip of each branch being pushed, using the installed TypeScript compiler. A failure stops the push. Uncommitted edits stay out of these checks.

The tests use synthetic media, a controlled playback clock and recorded canvas drawing commands. They cover route animation, map coverage, timeline timing, seeking and agreement between live and rendered overlays. They run offline without opening saved trips. Use Safari and a sample export to check decoding, sound, Apple Maps imagery and FFmpeg output after changes to those integrations.

Run `python3 -B tests/live_photo_media.py` on macOS after launching once to check Live Photo storage, reopening, video frames and audio with FFmpeg and the compiled photo helper.

## Browse Photos

Choose **Browse Photos** and grant TripCut Photos access if prompted. Search album names, expand nested folders, or choose All Photos, Favorites, Videos or Live Photos. Both date boundaries are inclusive in your Mac’s time zone. The browser loads 48 items at a time, newest first. It uses local thumbnails, so some iCloud items may show **No preview**.

Click to toggle items or Shift-click to select a range. **Select loaded** includes all loaded pages in the current view. Selections persist across albums and filters until you close the dialog. The browser requests higher-quality thumbnails sized for the display. iCloud-only media may have a smaller local preview or none.

- **Add to timeline** links the selection to Photos by default. TripCut saves editing previews and identifiers in batches of 16. On import and whenever a project opens, TripCut checks linked previews below 1,280 pixels on the long edge. It requests sharper versions from Photos in the background, using iCloud if needed, and saves improvements in the project. Offline, the existing preview stays available. Reopen the project to retry. Keep the originals in the same Photos library. Playback and scrubbing can fetch video previews, and selecting Play Live Photo retrieves its recording. Export requests full-quality sources from Photos and fails if a required source is missing. Fetches may need iCloud. The export cache lasts for the current session.
- **Copy originals now** uses the self-contained import path for the selected items. Choose this before adding media if the project needs to travel or work independently of Photos. Existing copied assets stay unchanged.
- **Use GPS only** reads selected coordinates and capture times in batches of 256. It saves no image, video or Photos identifier. These points shape the line between chronologically ordered, dated GPS stops without adding clips, numbered markers or time. Missing fixes or dates are skipped. The Map tab shows the saved count and lets you clear these points. Undo and redo cover these changes. GPS points can remain in undo history.
- **Stop after batch** keeps completed batches. Copied originals can be stopped after the current item.

Linked clips and GPS-only imports use Photos capture times in the Mac’s time zone. Media imported from other sources can contain local camera times instead. Check the sequence if mixing time zones.

The launcher builds the local PhotoKit helper from `PhotosLookup.swift` and `PhotosBrowser.swift` under `~/Library/Application Support/TripCut/`. The helper reads the library without modifying it. Use **Add media** for file import without Photos access.

Choose **Projects → Delete** and confirm to move the entire saved project folder, including its draft and copied media, to the Mac’s Trash. Other projects and originals in Photos stay intact. To restore a project, use **Put Back** in Finder’s Trash or move the folder back into TripCut/Projects, then reopen Projects.

## Review before importing

In **Browse Photos**, select candidates across albums or pages, then choose **Review selection**. The grid groups photos from the same day within five minutes and 300 metres of each group's first shot. The first 30 seconds stay together even if GPS jumps. Without GPS the window is two minutes. Videos and undated items start separately. In the All filter, select a photo to split its group or merge it with the preceding group.

- **K** keeps a clip. **S** skips it. **R** uses only its location and capture time, when available. **U** returns it to undecided. These choices never change the Photos library.
- Use the arrow keys to navigate, Space to enlarge the current preview, and Cmd+Z or Cmd+Shift+Z to undo or redo decisions within the open review. For a video or Live Photo, enlarge the shot and choose Play to fetch its recording on demand. The grid shows local thumbnails first, then requests 512-pixel previews for nearby items. Space requests up to 1,800 pixels. Both can use iCloud.
- **Save & close** leaves one resumable draft in the project. Open **Browse Photos → Resume review** to return to the last shot. The draft includes Photos identifiers, dates, locations and decisions. Images are requested as needed. Discarding clears the current draft. The previous project backup may retain a prior revision.
- **Add picks to timeline** imports kept shots and GPS-only points as one movie edit. Review the undecided count first. If some imports fail, resume to retry the remaining picks. You can also use direct import or **Use GPS only** without a review.

### Resume an interrupted review import

**Add picks to timeline** saves the full review and prepares media inside the project's hidden `.import` folder. Progress is saved after every batch of up to 16 linked items or each copied original. Choose **Pause after batch** or **Pause after this item** to stop. If TripCut closes unexpectedly, only work since the last saved checkpoint may need repeating.

Reopen the project and choose **Browse Photos → Resume import**. The counter shows how many picks are ready. **Resume review** lets you inspect pending picks, skip unavailable items, or change the route first. If you change between links and copied originals, TripCut prepares the picks in the new format. A copied Live Photo with a missing recording stays pending.

Prepared files survive a restart and are reused by Photos identifier. Restoring Photos access may be necessary for pending items. Already prepared clips can be added without Photos access. Linked projects still need access to the originals for export.

The timeline, route, undo history and draft completion are saved together. If the last save fails, reopen the project to check the saved state. A successful import is one undoable edit. Discarding an interrupted draft releases its temporary files. This recovery workflow applies to reviewed selections. Direct imports keep their existing behavior.

### Preview the route

After choosing shots, open **Preview route**. The map includes existing timeline clips and previously saved GPS points. Numbered circles are clip stops and gold diamonds are extra locations. Hover over a location in the list to find it on the map.

- **Picks only** keeps the route through your picks and any explicit GPS-only choices. This is the default.
- **All reviewed locations** also uses dated GPS from skipped and undecided shots. A dashed line shows the picks-only path. Extra locations bend the movement between clips without adding time, clips or numbered stops. The skipped media stays in Photos.
- Uncheck any location to exclude it from this batch. Unchecking a kept shot leaves the clip in the movie and lets TripCut estimate its position between nearby stops. This setting does not remove metadata from original files or older project backups.
- Points outside the first and last stops are saved but hidden by default. Enable the option to draw these extensions without adding playback time. When dates tie or the timeline is reordered, TripCut leaves ambiguous points out of playback and keeps them for later edits.
- **Use route** saves the choice to the review draft. **Cancel** discards the preview changes. Choose **Add picks to timeline** to apply clips and route as one undoable edit. With map style Off, the movie stays map-free until you enable a map style. Choose Offline route to preview without requesting Apple Maps imagery.

### Compare similar shots

Click **Compare** beside a moment, or Cmd-click undecided stills across moments and choose **Compare selected**. Live Photos count as one shot. Videos and unavailable items stay out of comparisons. The first pass leaves existing picks untouched.

After a round, the grid shows every kept shot from that comparison. Choose **Compare picks again** (C) to narrow the selection further. Earlier alternatives remain in the filmstrip. To compare picks from multiple moments, return to the review, open **Picks**, then choose **Compare all picks** or Cmd-click a subset. Starting another pass leaves the picks in place until you explicitly skip a photo or prefer its neighbour.

- The first pass follows capture order. Subsequent rounds and comparisons from Picks shuffle the queue and avoid pairing photos kept together when another pairing is available. The filmstrip and timeline stay in capture order. Resuming a round preserves the shuffled queue.
- Use **←** or **→** to prefer one side and skip the other. The survivor stays on its side for the next comparison. Winning the last comparison keeps the survivor.
- **K** keeps both for the next pass. **S** skips both. If one shot remains, decide on it individually.
- Use linked zoom and drag to inspect the same area in both images. **Fit** resets the view. Choose **▶ Live** to play a Live Photo.
- Click a skipped photo in the filmstrip to recover an alternative. Cmd+Z and Cmd+Shift+Z undo and redo decisions during the session.
- **Save & close** preserves the current pair for **Resume review**. **All shots** or Escape ends the round and returns to the grid with completed decisions intact. An unfinished survivor keeps its previous decision.

Motion previews may need iCloud. They are cached temporarily for this session and do not add clips to the project.

## Live Photos

Drag a Live Photo from Photos into TripCut. Choose **Play Live Photo** under **Photo motion** to use the recording. To retry or update an existing still, choose **Find Live Photo in Photos**.

Safari can supply just a still. For drops of unpaired photos (including Finder drops), TripCut Photos asks for Photos access on first use. The helper reads the system photo library locally, using asset identifiers or capture time / filename and a thumbnail comparison. It never edits the library. A matched recording may download from iCloud. If access is denied or no unique match is found, the still stays usable. Use Add media to import files without library lookup.

For manual pairing, in Photos, choose **File → Export → Export Unmodified Original**. Import the original image and its MOV together. TripCut pairs them by Apple content identifier. When identifiers are missing it accepts a unique matching filename stem and a MOV up to five seconds long. Import files separately to keep them as independent clips.

Choose **Clip → Photo motion → Play Live Photo** to play the recording once with its original sound and duration. Returning to a still, pan or zoom restores the photo duration. If the photo is already in your project, select **Attach Live Photo MOV** and choose its matching movie. Manually attached recordings are saved in the project. Linked Live Photos still depend on Photos.

## Media and privacy

Drag in photos and videos from Finder or Photos. Export unmodified originals from Photos to preserve capture times and GPS. Apple Maps uses online map imagery. Choose Offline route to display the route without fetching map backgrounds.

TripCut autosaves edits and media under `Projects/`. This folder is excluded from Git. Back it up separately and keep a backup of your Photos library for linked originals.
