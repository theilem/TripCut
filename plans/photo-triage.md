# Photo triage and route selection

**Status** — Stages 1–4 are implemented. See [Review before importing](../README.md#review-before-importing). See [Preview the route](../README.md#preview-the-route) for location controls. This builds on the [integrated Photos browser](photos-browser.md).

## The trip we want to tell

Imagine taking 12 photos at a lookout, one blurry shot on a ferry, and six photos on arrival. The movie might need two views from the lookout and one from the destination. The ferry shot still explains how you got there.

Let the user make two independent choices. **Which pictures belong in the movie? Which locations describe the journey?** Make it easy to keep both lookout views, use the ferry location without showing the photo, and exclude an unrelated detour entirely.

## Proposed workflow

1. **Browse Photos.** Select a broad set from an album or date range. Choose **Review selection** beside the existing **Add to timeline** shortcut. The review includes the selected items across pages and albums, never the rest of the library.
2. **Review moments.** Show a chronological contact sheet grouped by day and moment. Pick clear favorites directly. Open **Compare** only for close calls. A single item gets a quick keep or skip decision.
3. **Review the cut.** See the chosen shots in order, the estimated running time and a route preview. Switch between the full selection and the picks to spot missing parts of the trip.
4. **Add picks to timeline.** Link only the chosen media by default, preserve chronological insertion and existing edits, and make the import and its route changes one undoable action.

### Review screen

Illustrative counts for a new trip with three-second stills.

```text
‹ Photos     Norway · 19 candidates       3 picks · about 9 s     Save & close

Moments                 Lookout · 09:14 – 09:18            [Compare similar]
  Lookout    2 / 12     ┌───────────┐ ┌───────────┐ ┌───────────┐
  Ferry      0 /  1     │ ridge   ✓ │ │ ridge     │ │ friends ✓ │
  Arrival    1 /  6     └───────────┘ └───────────┘ └───────────┘
                        [All 19]  [Undecided]  [Picks 3]  [Skipped]

Route   ( ) Picks only   (●) All reviewed locations       [Review route]
                                              [Review 3 picks →]
```

Show the best available preview at its original aspect ratio. Offer Space for a larger view, K to keep, S to skip, and Cmd+Z to undo the last review decision. Keep review shortcuts scoped to the open dialog. Show remaining undecided items before importing. A skip never deletes media in Photos.

### Compare similar shots

```text
Lookout · ridge views                    3 of 6 seen        [Show all six]
┌─────────────────────────────┐     ┌─────────────────────────────┐
│          A · 09:14          │     │          B · 09:15          │
│                             │     │                             │
└─────────────────────────────┘     └─────────────────────────────┘
 [← Prefer A]   [Keep both]   [Skip both]   [Prefer B →]
```

- **Group conservatively.** Sort by capture time. Group stills within five minutes and 300 m of the first shot. Ignore GPS jumps for the first 30 seconds. Compare against the first shot to prevent a chain of short gaps merging an entire walk. Without GPS, use two minutes. Leave undated items for manual grouping. Allow split, merge and manual comparison.
- **Distinguish a moment from a duplicate.** A panorama and a portrait can be equally important. Start comparisons on request, with the option to select a subset. Later, evaluate on-device visual similarity for surfacing near-duplicates. Never discard an image based on proximity or a score.
- **Find a favorite quickly.** Keep the preferred shot on its side and bring in the next challenger. Six similar shots need at most five decisive comparisons for one winner, versus fifteen for all pairs. The winner becomes a provisional pick. Keep alternatives accessible in the strip. This finds a favorite without claiming a complete ranking.
- **Let the user break the tie.** Keep both carries both shots forward and starts a fresh pair. Skip both sets them aside. Show all kept shots at the end of each pass and offer another comparison of those picks. The Picks filter supports a new pass across moments or a manually selected subset. If one item remains, show it alone. Allow any alternative to be promoted later. Explicit picks stay selected until the user changes them.
- The first pass follows capture order. Subsequent rounds and comparisons from Picks shuffle the queue and avoid pairing photos kept together when another pairing is available. The filmstrip and timeline stay in capture order. Resuming a round preserves the shuffled queue.
- **Support careful inspection.** Offer linked zoom for checking focus and faces. Let users play videos and Live Photos before deciding. Treat a Live Photo as one candidate. Pair ordinary videos with photos or other videos from the same moment.
- **Check the story.** Show picks per moment and estimated added duration using the project's photo length and video durations. Flag a moment with no picks gently. Later, an optional target duration could show how much time to trim without enforcing a quota.

## Route choices

Start with **Picks only** to preserve current behavior. Offer **All reviewed locations** for this batch, with a before-and-after route preview. Explain that skipped shots can contribute GPS to the saved project and exported route. Let the user exclude individual points, especially private locations, GPS errors and detours. Remember the choice with the review.

| Movie choice | Use location | Result |
| --- | --- | --- |
| Keep | Yes | Normal clip and map stop |
| Skip | Yes | Route bends through the location with no clip, numbered pin, pause, audio or added screen time |
| Skip | No | Omit entirely |
| Keep | No | Show the clip, ignore its GPS for routing, and use existing missing-location behavior |

**Example** — Choose the lookout and arrival, then skip the ferry photo. With all locations enabled, the marker travels from the lookout via the ferry to the arrival during the existing transition. The movie still has two clips. The capture timeline has two picture points. The route preview distinguishes extra locations from visible clips.

- Use the selected batch's valid GPS fixes as route geometry. Keep only the coordinates and capture times needed for route-only points after review. Do not copy skipped originals into the media archive. Removing a point from the route is separate from changing the photo's visibility.
- Keep the route between consecutive visible stops in chronological order. Use capture times to associate intermediate fixes, then animate by distance along the path with the existing easing. Preserve map timing, zoom, opacity and manual centers. Suggest a longer transition for a long detour. Keep route-only points out of automatic zoom calculations.
- For skipped fixes before the first or after the last visible shot, show optional route tails in the preview. Default to trimming those tails. Never silently add playback time. Flag missing times or ambiguous ordering for review. Do not invent GPS for skipped items.
- Rebuild spans after insertion or deletion. If clips are manually reordered across time, fall back to a direct connection for ambiguous spans and show a warning. Keep the saved points available if chronological order is restored.
- Apply existing missing-GPS interpolation along the enriched route. Verify hidden maps, identical coordinates, dateline crossings and multiple consecutive unlocated picks.

## Import performance

Reuse the [linked and GPS-only import paths](../README.md#browse-photos) for triage. The copy-originals option remains available for offline projects.

| Step | What TripCut needs |
| --- | --- |
| Browse | Small thumbnails and basic metadata for the visible page |
| Review | Capture times, GPS and identifiers for the selected batch. Request larger previews only for shots under inspection. |
| Use GPS only | Time and coordinates. No original, paired video, FFmpeg pass or project media entry. |
| Keep in movie | Link to Photos and save an editing preview. Fetch originals at export unless the user chooses to copy them up front. |

Measure time to the first review screen separately from time to a fully saved project. Test a mixed batch of local and iCloud-only assets. Check that the number of original requests follows the number of picks and that GPS-only operations make zero resource requests. Never fetch an original just to fill in missing GPS.

## Implementation sequence

1. **Review draft and contact sheet (implemented).** Reuse the batched lookup in [PhotosBrowser.swift](../PhotosBrowser.swift), returning IDs and times even for candidates without GPS. The review lookup supplies full timestamps separately from the browser grid. Request larger previews on demand. In [web/photos.ts](../web/photos.ts), hand the selection to a separate review module before import. Autosave a local draft keyed by project and Photos identifiers, including groups, decisions, exclusions and current position. Resume after reopening, flag unavailable assets, and offer discard. Keep draft history separate from timeline undo.
2. **Pairwise comparison (implemented).** Implement the comparison queue as a testable state transition. Add keyboard controls, undo, a filmstrip of alternatives and a summary. Run a small trial with one burst, a mixed moment and a long day. Check decision count, accidental skips and whether the user can recover a runner-up. Reuse the [browser preview work](photos-browser.md) when available.
3. **Route without extra clips (implemented).** Reuse the saved GPS points in [history](../web/history.ts) and [project storage](../projects.py). Older projects default to their current routes. In [web/map.ts](../web/map.ts), keep one camera per visible stop and build each connecting line from all fixes in that span. Keep route-only points out of the numbered stop list. Include route changes in [preview cache keys](../web/render.ts). Use the same geometry for review, live playback and export.
4. **Commit and recover (implemented).** Reuse [timeline import](../web/editor.ts). On interruption or iCloud failure, keep pending choices available for retry without duplicating successful imports. Clear a completed draft after the project saves. Test both linked and self-contained projects with Photos access revoked.

## Acceptance checks

- [x] Direct import still works. Reviewing, cancelling or resuming leaves existing movie edits unchanged.
- [x] A six-shot burst can yield one winner in five comparisons. Keep both, skip both, repeat and undo never lose access to a candidate.
- [x] A draft spanning multiple albums and more than 48 items survives reopening. Selecting the same asset twice does not duplicate it.
- [x] The ferry example changes the route with no change to clip count, timing, audio or timeline dots. Excluding the ferry point removes the bend in both preview and export.
- [x] Undo, redo, save and reopen restore picks and route geometry together. A skipped original never appears in the project media folder.
- [ ] Test with synthetic fixtures first, then a real trip in Safari. Keep personal photos, identifiers and GPS out of the repository.

**Recovery checks** — [Reviewed import](../web/review-import.ts) checkpoints prepared assets separately from the movie. [Project storage](../projects.py) restores them after restart. The final save commits the clips, route and undo entry together. Automated tests cover revocation, pausing, a failed final save, stale retries, missing checkpoint files and cold restarts. Synthetic browser trials verified linked and copied imports, denied Photos access, reload, route exclusions, undo and redo. A 61-item synthetic review spanning two albums retained two picks, 58 route points and one exclusion. A real-library Safari trial remains useful.
