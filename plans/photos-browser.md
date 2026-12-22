# TripCut Photos browser expansion

**Status** — [Stage 1 shipped](https://github.com/theilem/TripCut/commit/7564e05040b1f11d080f06a32d391b2e35ae8e1a). Stages 2 and 3 are optional future work.

The goal is to find the photos and videos from a trip, review them, and add them to the timeline without exporting files from Apple Photos. Keep browsing local and read-only. Projects should still play after Photos access is revoked.

## Stage 1 · Integrated browser (complete)

[Browse Photos](../README.md#browse-photos) opens inside the editor. It supports nested folders, album name search, Favorites, Videos, Live Photos, inclusive date filters, and thumbnail pages of 48 items. Click toggles selection and Shift-click selects a range. Selection survives album and filter changes. **Select loaded** covers only the pages loaded in the current view.

Selected items go through the existing chronological import, undo, and autosave flow. TripCut copies the media into the project, including the paired Live Photo recording when available. Drag-and-drop and file import remain available.

The initial browser test used synthetic media. When resuming, first check Safari against a real Mac Photos library, including permissions, a nested album, an iCloud item, and Live Photo playback after reopening a project.

For the proposed step between selection and import, see [Photo triage and route selection](photo-triage.md). It covers side-by-side comparisons and using skipped shots to trace the trip.

## Stage 2 · Find and review media for the current trip

Suggested order, with each item independently shippable.

- [ ] **Use trip dates.** Add a button to fill the existing date fields from the earliest and latest dated clips. Ignore undated clips, disable the button when none have dates, and keep both fields editable. Test a single-day trip and a manually reordered timeline.
- [ ] **Show what’s already in the timeline.** Persist the Photos asset identifier alongside the project media ID for direct imports. Show an “Already added” badge across albums and offer to hide those items. Allow intentional repeats. Update badges after removal, undo, redo, and reopening. Treat older clips without an identifier as unknown. Filenames alone are unreliable.
- [ ] **Preview before importing.** Let Space open a larger still or play a video or Live Photo. Let arrow keys browse and Escape return to the same scroll position and selection. Keep the movie editor’s shortcuts inactive while browsing. Stop playback on close and show progress or a retry option for iCloud downloads.
- [ ] **Filter by map area.** Start with a map fitted to the trip’s GPS points when available. Let the user pan and zoom, then apply the visible area alongside album and date filters. Apply the filter before pagination so counts and later pages agree. Make missing GPS explicit and let the user clear the area.
- [ ] **Select a whole album or filtered result.** Keep this distinct from **Select loaded**. Show the total before importing, deduplicate overlapping selections by asset ID, and fetch full media only once import starts. Test with more than 48 items and verify that stopping preserves completed imports.

## Stage 3 · Investigate Apple search and groupings

- [ ] Check the public PhotoKit and PhotosUI capabilities on the supported macOS versions. Prototype Apple’s native picker from the existing Mac helper before committing to a second browsing interface.
- [ ] Test named people and pets, places, objects such as “mountains”, and natural-language searches. Check shared albums, Memories, and curated collections separately. Record what works in the Photos app, the system picker, and the public API.
- [ ] Verify whether picker selections return identifiers usable for exact Live Photo pairing, capture time, GPS, and duplicate detection. Test cancellation and restricted access.
- [ ] If the picker adds useful search, offer it alongside the integrated browser and reuse the import flow. If a capability is unavailable, document the limitation and keep the fallback of searching in Photos and dragging results into TripCut. Avoid private Photos databases and APIs.

## Where to resume

Start with **Use trip dates** in [web/photos.ts](../web/photos.ts) and [index.html](../index.html). The existing page request already accepts `from` and `through`. Compare project capture dates as calendar dates to avoid shifting a day through UTC conversion.

- [PhotosBrowser.swift](../PhotosBrowser.swift) handles PhotoKit queries, thumbnails, and selected resources. [PhotosLookup.swift](../PhotosLookup.swift) handles permission and helper dispatch.
- [server.py](../server.py) bridges the `photos-browser` endpoint to the helper. [web/editor.ts](../web/editor.ts) finishes timeline insertion. Review [projects.py](../projects.py) and [web/history.ts](../web/history.ts) before adding persistent asset identifiers.
- Extend [browser tests](../tests/photos.test.cjs) and [media integration tests](../tests/live_photo_media.py). Run `npm run build`, `npm test`, and, for media changes, `python3 -B tests/live_photo_media.py` after launching TripCut once on macOS. Keep personal library data out of fixtures and Git.
