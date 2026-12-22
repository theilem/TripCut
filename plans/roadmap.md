# TripCut roadmap

TripCut runs locally in Safari on macOS. Start with the [user guide](../README.md) and [development instructions](../AGENTS.md). For a specific change, use the [module map](../README.md#how-it-works) to find the code and tests.

**Current state** — The integrated Photos browser and all four stages of photo triage have shipped. No feature is currently in progress. The options below are suggestions for a future request.

## What is already working

| Area | Behaviour to preserve |
| --- | --- |
| Photos | Browse albums and folders, filter by dates or media type, select across pages, link by default, copy on request, or use GPS alone. Linked previews upgrade in the background, including in older projects. |
| Review | One resumable draft per project. Group, split, merge, compare, recover alternatives and repeat on picks. The first round is chronological. Later rounds reverse the previous order, avoid recent Keep both pairs when possible and resume in the saved order. |
| Routes | Preview picks against all reviewed locations. Exclude individual fixes and optionally show route extensions. Extra points bend the animated line without changing the cut duration or clip count. |
| Recovery | Reviewed imports checkpoint linked batches or individual copies. Prepared picks survive restarts. The final project revision applies the route and clips as one undoable edit. |
| Editor | Chronological insertion, clip settings, Live Photos, animated maps, a capture-time overlay, live and rendered playback, MP4 export, local autosave and recoverable project deletion. |

The [triage plan](photo-triage.md) records the completed stages. The [Photos browser plan](photos-browser.md) is a separate workstream. Its original description of copying all media predates linked imports. Follow the [current storage rules](../README.md#projects-and-privacy).

## Suggested next steps

### 1. Validate the full workflow in Safari

Previous automated browser trials used synthetic data in Chrome. A real-library Safari pass is still outstanding. Use a disposable project and a small sample the user is comfortable testing.

- [ ] Open the bookmarked editor, browse a nested album, check day-first date entry and select overlapping items across albums. Include an iCloud-backed item if available.
- [ ] Compare a burst, keep both, repeat, save midway and reopen. Check that the same pair returns and the filmstrip stays chronological.
- [ ] Keep two photos and skip one between them. Switch route modes and exclude the middle point. Check the bend, clip count and duration.
- [ ] Pause a reviewed import, reopen the project and resume. Verify exactly one clip per pick and one undo for clips and route. Repeat with copied originals.
- [ ] Test a portrait video first, a Live Photo with sound and a large map zoom change. Compare live playback, rendered preview and a downloaded export. Check for black frames, stretching, overlay jumps and missing map imagery.

Record any reproducible issue with synthetic inputs before changing code. Keep personal photos, library identifiers and location data out of reports and fixtures.

### 2. Make GPS outliers easier to spot

**Observed limitation** — Two photos taken three seconds apart had recorded locations roughly 940 m apart. The burst rule now keeps such photos together. The recorded GPS can still send the route on a detour. The current workaround is to uncheck the location in **Preview route**.

**Possible improvement** — Flag a suspicious jump followed by a return near the preceding stop. Let the user inspect it and decide whether to exclude it. Preserve legitimate travel and the original metadata. Test sparse samples, equal timestamps, genuine fast travel, missing GPS and dateline crossings. Start in [route-plan.ts](../web/route-plan.ts), [route-review.ts](../web/route-review.ts) and [route tests](../tests/route-review.test.cjs).

### 3. Chapters for sub-trips

Day chapters have shipped in [chapters.ts](../web/chapters.ts). Next, detect sub-trips from a jump that is large for this trip or several days without photos. Treat day trips from one base as a single sub-trip. Open each with a full-screen map card. Then offer place names from Apple as an option, because looking them up sends locations to Apple.

### 4. Expand the Photos browser

The next small feature proposed in [browser stage 2](photos-browser.md) is **Use trip dates**. Fill From and Through from the earliest and latest dated clips. Ignore manual clip order, leave both fields editable and disable the action when all clips are undated. Test same-day trips and date boundaries without UTC shifts. Start in [photos.ts](../web/photos.ts), [dates.ts](../web/dates.ts) and [index.html](../index.html).

Other independent ideas can ship separately.

- Mark items already on the timeline and optionally hide them. Allow intentional repeats. Linked clips have Photos identifiers. Copied and older clips may lack them. Avoid filename matching.
- Offer large previews and motion playback directly in Browse Photos. These controls already exist in review.
- Select a whole filtered result beyond **Select loaded**, and optionally filter by a map area before pagination.
- Investigate public Apple picker support for people, pets, places and other search categories. Check actual availability before promising a feature. Keep the existing browser and drag-and-drop paths.

## Engineering follow-ups

- **Safari coverage.** The checked-in suite tests logic, recorded canvas commands, storage and FFmpeg. Earlier end-to-end browser trials were separate. Consider a reproducible browser fixture that exercises the review and resume flow without access to a personal library.
- **Map reliability.** Apple Maps can fail to supply snapshots. Export currently warns if detail is missing. Measure failed views and retry behaviour on long transitions before changing [snapshot caching](../web/snapshots.ts). Keep offline routes usable.
- **Import performance.** Measure time to first thumbnails, time to first comparison and time to save on a large mixed local/iCloud batch. Check request counts before tuning. GPS-only reads should never fetch originals. Direct imports retain completed work when stopped. Checkpointed resume belongs to reviewed imports.
