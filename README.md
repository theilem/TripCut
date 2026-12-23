# TripCut

A local macOS trip video editor with photo motion, video trimming, animated routes and a capture timeline.

## First launch

Install the Xcode Command Line Tools, Python 3, Node.js 24 LTS with npm, and FFmpeg 6 or newer (including ffprobe). Double-click **Start TripCut.command** and keep its Terminal window open while editing. Bookmark [TripCut](http://127.0.0.1:8747/) in Safari.

The launcher installs locked web dependencies on first use and builds the editor when its sources change. It uses a project-local Node installation in `.toolchain/bin` if present. The launcher compiles `Media.swift` on first use and after source changes. The first launch can take a little longer. The generated `Media` executable stays local.

## Make a first movie

1. Open **Browse Photos**, select a few shots and choose **Review selection**. For a quick edit, skip review with **Add to timeline** or import files with **Add media**.
2. Press **C** to compare similar photos side by side. Use **←** or **→** to choose a favourite. Open **Preview route** to see how skipped shots could fill gaps in the route, then choose **Use route** and **Add picks to timeline**.
3. Select a clip, adjust its motion and map, then press Shift+Space to preview from that clip. Choose **Export MP4** when the movie is ready.

For project handoff, see [storage and backups](#projects-and-privacy), the [module map](#how-it-works), [development workflow](AGENTS.md) and [roadmap](plans/roadmap.md).

## Browse Photos

Choose **Browse Photos** and grant TripCut Photos access if prompted. Search album names, expand nested folders, or choose All Photos, Favorites, Videos or Live Photos. Enter dates as DD.MM.YYYY. Both date boundaries are inclusive in the trip time zone. The browser loads 48 items at a time, newest first. It uses local thumbnails, so some iCloud items may show **No preview**.

Click to toggle items or Shift-click to select a range. **Select loaded** includes all loaded pages in the current view. Selections persist across albums and filters until you close the dialog. The browser requests higher-quality thumbnails sized for the display. iCloud-only media may have a smaller local preview or none.

- **Add to timeline** links the selection to Photos by default. TripCut saves editing previews and identifiers in batches of 16. On import and whenever a project opens, TripCut checks linked previews below 1280 pixels on the long edge. It requests sharper versions from Photos in the background, using iCloud if needed, and saves improvements in the project. Offline, the existing preview stays available. Reopen the project to retry. Keep the originals in the same Photos library. Playback and scrubbing can fetch video previews, and selecting Play Live Photo retrieves its recording. Export requests full-quality sources from Photos and fails if a required source is missing. Fetches may need iCloud. The export cache lasts for the current session.
- **Copy originals now** uses the self-contained import path for the selected items. Choose this before adding media if the project needs to travel or work independently of Photos. Existing copied assets stay unchanged.
- **Use GPS only** reads selected coordinates and capture times in batches of 256. It saves no image, video or Photos identifier. These points shape the line between chronologically ordered, dated GPS stops without adding clips, markers or time. Missing fixes or dates are skipped. The Map tab shows the saved count and lets you clear these points. Undo and redo cover these changes. GPS points can remain in undo history.
- **Stop after batch** keeps completed batches. Copied originals can be stopped after the current item.

The trip time zone sets the Photos date filters, timeline scale and movie clock. TripCut starts with your Mac’s zone and saves the selection with the project. New Photos imports preserve the capture instant. File imports use the offset embedded in the photo or video when available.

**Movie → Set trip time zone from GPS** is on by default. TripCut uses the most common time zone across timeline clips, counting each recorded or adjusted pin once. GPS-only points and missing, ignored or estimated locations do not vote. A tie or no usable pins selects the fallback zone. Turn off automatic selection to set one fixed zone for the trip.

All clips use the trip clock unless you choose **Clip → Edit date & time** and select **GPS** or a named zone for that clip. Select **Trip** to remove the override. Changing the display zone preserves capture instants and clip order. The [offline lookup](https://github.com/photostructure/tz-lookup) is approximate near borders.

For older projects and files without an offset, open **Movie → Times without a recorded offset**. Set **Original time zone** to the Mac’s zone at import for older Photos projects, or the camera’s zone for local files. It defaults to the Mac’s zone when the project is first opened with this feature. If sources used different clocks, correct individual clips as needed.

The launcher builds the local PhotoKit helper from `PhotosLookup.swift` and `PhotosBrowser.swift` under `~/Library/Application Support/TripCut/`. Photos access is read-only except when you explicitly confirm creation of a new album. Use **Add media** for file import without Photos access.

## Review before importing

In **Browse Photos**, select candidates across albums or pages, then choose **Review selection**. The grid groups photos and videos from the same day within five minutes and 300 metres of each group's first shot. The first 30 seconds stay together even if GPS jumps. Without GPS the window is two minutes. Undated items start separately. Reviews started before videos were grouped are updated when you open them. Your decisions and manual splits or merges stay. In the All filter, select a photo to split its group or merge it with the preceding group.

- **K** keeps a clip. **S** skips it. **R** uses only its location and capture time, when available. **U** returns it to undecided. These choices never change the Photos library.
- Use the arrow keys to navigate, Space to enlarge the current preview, and Cmd+Z or Cmd+Shift+Z to undo or redo decisions within the open review. For a video or Live Photo, enlarge the shot and choose Play to fetch its recording on demand. The grid shows local thumbnails first, then requests 512-pixel previews for nearby items. Space requests up to 1800 pixels. Both can use iCloud.
- **Save & close** leaves one resumable draft in the project. Open **Browse Photos → Resume review** to return to the last shot. The draft includes Photos identifiers, dates, locations and decisions. Images are requested as needed. Discarding clears the current draft. The previous project backup may retain a prior revision.
- **Add picks to timeline** imports kept shots and GPS-only points as one movie edit. Review the undecided count first. If some imports fail, resume to retry the remaining picks. You can also use direct import or **Use GPS only** without a review.

### Create an Apple Photos album

TripCut checks album names in Apple Photos. If **Munich** and **Munich (2)** already exist, TripCut suggests **Munich (3)**. You can edit the suggestion before confirming. TripCut checks again before creation and leaves existing albums untouched.

From the timeline, choose **Export album…** beside **Export MP4**. Check the album name and item count, then choose **Create album**. Each Photos original appears once, without movie edits or trims. TripCut saves the Photos identifier for new **Copy originals now** imports so you can include them too. Files and older copies without a Photos identifier are skipped. The dialog shows how many clips will be skipped. The button is disabled if no clip has a Photos identifier.

Before adding picks to the timeline, choose **Create albums…** in the review grid. Select **Picks**, **Skipped items** or both. Each checkbox shows the item count across all review filters, including videos and Live Photos. Empty groups are disabled. Undecided and GPS-only items stay out.

Enter the name once. For example, **Munich** gives you **Munich** for picks and **Munich – Skipped** for skipped items. TripCut checks only the selected names. Review the names and counts before confirming. Choosing both creates both albums in one Photos transaction.

The skipped album lets you review your decisions in Photos. TripCut never deletes anything from Photos. If you change your mind in TripCut later, the album still reflects your decisions at the time you created it.

Choose **Finish review** to clear the draft and return to Browse Photos without adding anything to the timeline. Choose **Back to review** to keep the draft or add the picks to your movie.

### Resume an interrupted review import

**Add picks to timeline** saves the full review and prepares media inside the project's hidden `.import` folder. Progress is saved after every batch of up to 16 linked items or each copied original. Choose **Pause after batch** or **Pause after this item** to stop. If TripCut closes unexpectedly, only work since the last saved checkpoint may need repeating.

Reopen the project and choose **Browse Photos → Resume import**. The counter shows how many picks are ready. **Resume review** lets you inspect pending picks, skip unavailable items, or change the route first. If you change between links and copied originals, TripCut prepares the picks in the new format. A copied Live Photo with a missing recording stays pending.

Prepared files survive a restart and are reused by Photos identifier. Restoring Photos access may be necessary for pending items. Already prepared clips can be added without Photos access. Linked projects still need access to the originals for export.

The timeline, route, undo history and draft completion are saved together. If the last save fails, reopen the project to check the saved state. A successful import is one undoable edit. Discarding an interrupted draft releases its temporary files. This recovery workflow applies to reviewed selections. Direct imports keep completed batches but have no resumable review draft.

### Preview the route

After choosing shots, open **Preview route**. The map includes existing timeline clips and previously saved GPS points. White circles are clip stops and gold diamonds are extra locations. Hover over a location in the list to find it on the map.

- **Picks only** keeps the route through your picks and any explicit GPS-only choices. This is the default.
- **All reviewed locations** also uses dated GPS from skipped and undecided shots. A dashed line shows the picks-only path. Extra locations bend the movement between clips without adding time, clips or stops. The skipped media stays in Photos.
- Uncheck any location to exclude it from this batch. Unchecking a kept shot leaves the clip in the movie and lets TripCut estimate its position between nearby stops. This setting does not remove metadata from original files or older project backups.
- Points outside the first and last stops are saved but hidden by default. Enable the option to draw these extensions without adding playback time. When dates tie or the timeline is reordered, TripCut leaves ambiguous points out of playback and keeps them for later edits.
- **Use route** saves the choice to the review draft. **Cancel** discards the preview changes. Choose **Add picks to timeline** to apply clips and route as one undoable edit. With map style Off, the movie stays map-free until you enable a map style. Choose Offline route to preview without requesting Apple Maps imagery.

### Compare similar shots

Press **C** in the grid or enlarged preview to compare the current moment. A single photo or video opens on its own. Press **↑** to keep it or **↓** to skip it. Either choice takes you straight to the next moment or back to the grid at the end. Videos show a play button throughout the review. Click it in the grid or the large view to watch the recording. The previews of neighbouring moments also outline videos in yellow. If the moment has no available undecided items, TripCut finds the next one, wrapping to the start. You can also click **Review** or **Compare** beside a moment.

To review one shot from a group or compare a custom set, move with **←** and **→**, press **M** to select or deselect each shot, then press **C**. Cmd-click also toggles selection across moments. Live Photos count as one shot. Unavailable items are excluded. The first pass leaves existing picks untouched.

Each round pairs photos and videos once, in capture order. A video can face a photo or another video. With eight shots, choose between 1 and 2, then 3 and 4, then 5 and 6, then 7 and 8. Press **←** or **C** to start the next round when at least two picks remain. Stop whenever you have enough picks with **N** for the next eligible moment or **Enter** to return to review. Earlier alternatives remain in the filmstrip. To compare picks from multiple moments, return to the review, open **Picks**, then choose **Compare all picks** or Cmd-click a subset. Starting another pass leaves the picks in place until you explicitly skip a photo or prefer its neighbour.

- The previous and next moments appear on either side of the filmstrip with their times, up to two small previews, whether they contain photos or videos, their picks and the time between them and the shots on screen. Use them to judge whether a weaker shot is needed to tell the story. A dimmed preview means that moment has no picks. Click either side to go to that moment. If everything there is already decided, you can compare its picks again or recover skipped shots.
- **Decide again** or **D** clears a finished moment's decisions and compares all its shots from the start, including skipped ones. The button is also beside finished moments in the All filter. Cmd+Z restores the earlier decisions.
- At the end of a round, press **→ Keep all** or **↓ Skip all** to decide on the remaining picks and open the next moment. Both return to the grid when there are no more moments. **↑** also keeps all picks. If you skip every shot, TripCut goes straight to the next moment or back to the grid without showing an empty summary. **Cmd+Z** undoes a bulk skip even after the next moment opens.
- The first pass follows capture order. Each new round reverses the previous round’s order, with small adjustments to avoid repeating a pair kept together. Recovered alternatives from earlier rounds join at the end. The filmstrip and timeline stay in capture order. Resuming a round preserves the saved order.
- Use **←** or **→** to prefer one side and skip the other. The winner is kept immediately and waits for the next round.
- **Shift+←** keeps A and replaces it with the next photo. **Shift+→** does the same for B. The other photo stays in place. For example, with 1 and 2 on screen, Shift+← keeps 1 and shows 3 on the left against 2 on the right. These controls appear while another photo is waiting.
- **↑** or **K** keeps both for the next pass. **↓** or **S** skips both. Use the same keys to keep or skip an unpaired photo at the end of any round. If kept, it starts the next round with a partner. When the zoom slider has focus, the arrows adjust zoom.
- Use linked zoom and drag to inspect the same area in both images. **Fit** resets the view. Choose **▶ Live** to play a Live Photo.
- Click a skipped photo in the filmstrip to recover an alternative. Cmd+Z and Cmd+Shift+Z undo and redo decisions during the session.
- **Save & close** preserves the current pair for **Resume review**. **All shots** or Escape ends the round and returns to the grid with completed decisions intact. The current pair keeps its previous decisions.

Motion previews may need iCloud. They are cached temporarily for this session and do not add clips to the project.

## Live Photos

Drag a Live Photo from Photos into TripCut. Choose **Play Live Photo** under **Photo motion** to use the recording. To retry or update an existing still, choose **Find Live Photo in Photos**.

Safari can supply just a still. For drops of unpaired photos (including Finder drops), TripCut Photos asks for Photos access on first use. The helper reads the system photo library locally, using asset identifiers or capture time / filename and a thumbnail comparison. Live Photo lookup leaves the library unchanged. A matched recording may download from iCloud. If access is denied or no unique match is found, the still stays usable. Use Add media to import files without library lookup.

For manual pairing, in Photos, choose **File → Export → Export Unmodified Original**. Import the original image and its MOV together. TripCut pairs them by Apple content identifier. When identifiers are missing it accepts a unique matching filename stem and a MOV up to five seconds long. Import files separately to keep them as independent clips.

Choose **Clip → Photo motion → Play Live Photo** to play the recording once with its original sound and duration. Returning to a still, pan or zoom restores the photo duration. If the photo is already in your project, select **Attach Live Photo MOV** and choose its matching movie. Manually attached recordings are saved in the project. Linked Live Photos still depend on Photos.

## Edit and export

- **Trip timeline** keeps clips in capture order, including when you reopen an older project or undo an edit. New clips appear after any clips with the same capture time. Undated clips go last.
- **Clip → Edit date & time** lets you set the local date (DD.MM.YYYY), time (HH:MM or HH:MM:SS) and time zone for a photo or video. Choosing a zone converts the displayed time while preserving the instant. To correct a camera clock, select the zone first, then enter the correct time. If the hour occurs twice, choose the intended UTC instant. **Apply** moves the clip into chronological order and keeps it selected. **Restore original** clears both overrides. These changes affect only the project.
- **Clip** sets a photo’s duration and motion. Choose a still, pan, zoom or Live Photo recording. A zoom can move toward or start from the centre, a side or a corner. A pan can zoom in or out as it moves. New photos get a random mix of these, and neighbouring photos never repeat the same pan or zoom. **Movie → Shuffle photo motion** picks new motion for every photo whose motion you have not chosen yourself. **Reset** includes a clip again. In projects from older versions, plain pans count as automatic and other motions as your choice. For videos, set start and end times, crop the edges and change speed from 0.25× to 4×. Check the framing before filling the 16∶9 canvas.
- **Movie** sets the default photo duration and controls the date, time and capture timeline overlays. The marker moves between shots during transitions. **Timeline style** sets how the trip is drawn:
  - **True time** (default) spaces shots by elapsed time, joins shots taken close together and marks each midnight.
  - **Day by day** gives every day an equal segment that fills as its shots appear. A day without shots is thinner.
  - **Current day** shows one day from 06:00 to midnight, with its number in the trip.
  - **Simple line** shows only the days and your position.
  - **Altitude** draws the ground along the route of the current day, from its first to its last shot, with the height at your position. See [Altitude](#altitude).

  **Horizontal axis** switches every style except **Day by day** from time to distance. Shots are then spaced by the kilometres along the route, and the marker keeps pace with the pin on the map. **Current day** and **Altitude** count from the first shot of the day. Only stretches with a visible route line or tracked altitude count, so a hidden drive or flight does not squeeze the rest. Such a jump gets a short dashed gap with the straight distance, such as 220 km. In **Altitude**, a dashed line also joins the heights on both sides of any untracked stretch, on either axis. A trip without any such stretch keeps the time axis.

  **Day by day** and **Current day** start each day at 04:00, like chapters. A trip within one day uses **True time** for both.
- **Movie → Chapters for new days** marks where a new day starts. It is on for new projects and off in older ones until you enable it. The picture fades through black at the cut while the map and capture timeline stay visible. The movie shows a title such as "Day 3" over the first shot. **Fade duration** sets the length of each fade from 0.2 to 3 seconds. Chapters add time to the movie, so clips keep their full length. With the default of 1 second, a new day adds 2 seconds. A title adds no time. It appears with the picture and stays for up to 2 seconds after the fade, or for half of a shorter clip. During the fades photos keep moving, videos hold their first or last picture in silence, and music continues unless you choose to [fade it](#add-music). A day starts at 04:00 on the clock shown for the clip, so a late evening stays with the day before. Day numbers follow the calendar. Days with one or two clips fade without a title. Turn off **Show day titles** to use plain fades for all days. Titles you type or choose for a clip still appear. A movie from a single day has no automatic chapters.
- **Movie → Fade out at the end** fades the picture, map, timeline and sound together over up to 5 seconds. It is 2 seconds in new projects and off in older ones. The fade adds time after the last clip. A photo keeps moving. A video first fades its own sound, then holds its last picture. Music fades for at least as long as the picture, even if its own fade is shorter.
- **Clip → Chapter** changes the selected clip. Choose **Fade with title**, **Fade only** or **None**, and type your own title or leave it empty for the default. Choices for a detected day stay with that day when you add earlier clips. A chapter you add to any other clip stays with that clip. Purple labels on the timeline open these settings.
- **Map** offers **Off**, **Offline route** and **Apple Maps**. Automatic zoom fits the clips just before and after, including those at estimated positions. Adjust it for the trip, then fine-tune visibility, opacity and framing per clip. Drag the map in the preview to set a centre, scroll or pinch around the pointer to zoom, or choose **Follow location** to reset the centre. **Opacity** starts at 70% over landscape photos and videos and 100% beside portrait and square ones. **Auto** returns an adjusted clip to that default. Enable **Animate map during clip** to frame the start and end separately. Set the transition to the next clip for slower or faster movement. Available time depends on both clips’ lengths.
- **Adjust location** opens a separate map for the selected clip. Choose **Offline route** or **Apple Maps** in the Map tab first. Drag the gold pin, click to place it, or focus the map and use the arrow keys to fine-tune it. Drag the background to pan and scroll to zoom. **Apply location** saves one project edit. **Cancel** or Escape discards the adjustment. The original media and Photos library stay untouched.
- **Ignore GPS & estimate** replaces a bad reading with a position along the route, using capture time or even spacing between surrounding stops. At a trip boundary the nearest known stop is used. Without another location, the clip has no estimate. The estimate updates as you edit the route. Choose **Original location** and apply to clear a correction. For a clip imported without GPS, this restores the usual missing-location behaviour.
- **GPS-only points** shape the route without adding clips. See, move and remove them in the map editor. **Map → Add GPS points from this day…** opens Photos on the day of the selected clip. Estimated positions follow the capture times of these points.
- **Adjust GPS-only point** lets you select an extra point by capture time and move it on the map. Moving a point changes the path without creating another clip or camera stop.
- **Map editor** in the trip timeline, also under **Map → Open map editor…**, shows every clip, GPS-only point and estimated position on one large map. Possible outliers are red, and **Next GPS check** jumps between them. A red number on the **Map editor** button counts GPS-only points that may be wrong. Choose a day to look at it alone. Click a point or use ← and → to step through time. The panel shows how far it is along the route, and how long, from the last and to the next recorded or adjusted position. Estimated clips and points added by hand are passed over. Drag the selected point to move it. For clips you can ignore the GPS, confirm it or return to the recorded position. GPS-only points can be moved or removed. **Show photo** (or Space) finds the picture or video behind one in Photos by its recorded time and place, because projects store no link to it, and shows it over the map. **Add to timeline** then turns the point into a clip linked to Photos, at the same time and position. **Show photos from** a day reads the times and positions of that day's Photos items, up to 480, and shows them as hollow circles. Add single ones or all shown as GPS-only points. No photo is copied, and Photos stays unchanged. Choose **＋ Route point** and click, or double-click the map, to lead the route through a place without a photo, such as around a peak. A preview shows which two points it goes between. With a point selected, its own stretches are preferred. TripCut works out the time of these points from steady movement and updates it when you move them. If you know when you were there, enter it and choose **Set time**. It must lie between the clips, GPS-only points and other fixed times around the point. Points without a fixed time then adapt to it, and **Estimate time again** removes it. Undo and redo work inside the editor. **Apply changes** saves everything as one project edit, and **Discard** drops it.
- **Check suspicious GPS** by clicking a red **GPS** badge or **Next GPS check →**. TripCut marks a clip when its position would need an unlikely jump, such as 3 km within a minute on a hike. When it cannot tell which of two clips is off, it marks both. **Ignore GPS & estimate** places the clip along the route instead. **GPS is right** clears the badge. Clips with an adjusted pin are never marked.
- **Review time zones** by clicking a blue **Zone** badge or **Next zone mismatch →**. The editor shows the trip and GPS clocks for that clip. Apply **GPS** or a named zone to clear the badge and skip this clip on subsequent jumps. Choosing **Trip** restores the badge if the zones still differ.
- **Review hidden lines** by clicking the amber **Gap** badge on the departing thumbnail. **Next gap →** cycles through lines hidden by the trip threshold. Choose **Hide line** to keep a line hidden and clear its badge, or **Show line** to draw it. Returning to **Trip setting** restores the badge if the gap still meets the threshold.
- **Route lines** connect stops by default. In **Map**, enable **Hide long route lines** and drag the slider to see the map and hidden line count update. Each trip remembers its threshold from 0.5 to 100 km, starting at 10 km. Each line uses the direct distance between adjacent stops, including estimated and manually adjusted positions. For a particular journey, select the departing clip and set **Route line to next clip** to **Hide line** or **Show line**. Choose **Trip setting** to remove the override. The camera and marker still follow the same path and timing.

**Play movie** starts live playback. **Play from here** starts at the selected clip. For a closer check of the export, enable **Rendered preview** to generate a 1280 × 720 movie. **Export MP4** produces 1920 × 1080 at 30 fps with H.264 video and AAC stereo audio. HDR videos and Live Photo recordings (HLG or PQ) are converted to standard colour. A progress window covers fetching, map drawing and encoding. TripCut fetches linked originals first, so a missing one stops the export early. Choose **Cancel** or press Escape to stop. If the automatic download does not start, use **Download MP4** before ending the session. TripCut keeps the last two exports until then.

| Editor shortcut | Action |
| --- | --- |
| ← / → or Home / End | Move between clips or jump to the first / last clip |
| Space / Shift+Space | Play or pause / play from the selection |
| Delete | Remove the selected clip immediately while editing |
| Cmd+Z / Cmd+Shift+Z | Undo / redo, including deletions and clip settings |
| F / Esc / ? | Toggle fullscreen / return to editing / show shortcuts |

### Altitude

Choose **Movie → Timeline style → Altitude** to draw the ground along your route. TripCut looks up terrain heights along the same line the map uses, including GPS-only points, so photos need no altitude of their own. The line between two shots is an estimate, and the terrain follows it. Bridges, tunnels, cable cars and flights show the ground, and the sea counts as 0 m. During a transition, the marker shows the moment at which the route reached the pin on the map. GPS-only points between two shots set those moments, so a long rest passes quickly without the pin rushing ahead.

Altitude is tracked wherever the route line to the next clip is shown. **Map → Altitude to next clip** changes this for a single stretch. It works with every map style, including **Off**. If terrain cannot be loaded, the timeline stays flat there and TripCut tries again later.

Heights come from [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) by Mapzen on AWS. Its [sources ask for credit](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) when you publish a movie that uses them.

### Add music

Choose **Movie → Add song…** and pick an MP3, M4A, WAV, AAC, AIFF or FLAC file. TripCut copies it into the project. Copy-protected Apple Music downloads cannot be used. Set the music volume, skip an introduction with **Start song at** and choose the length of the final fade. **Repeat a short song** overlaps its end and start to fill the movie. **Fade music at chapters** lowers the song to 30% of its volume while a chapter fades to black and raises it again with the next picture. It follows **Fade duration** and is off by default. Undo covers every change, including a replaced or removed song.

The song drops to 20% while a video or Live Photo has sound, with half-second ramps before and after. Change this per clip under **Clip → Sound**. **Clip only** silences the song, **Music only** mutes the clip and **Both at full volume** turns off the automatic drop.

**Sample songs** lists the audio files in the `Music` folder beside the launcher. Listen to one, then choose **Use this song**. TripCut copies it into the project, so the project keeps working if the folder changes. The list is grouped by the subfolders of `Music`, one level deep. Add your own files or subfolders to list them too. Songs outside a subfolder appear under **Other songs**. Git ignores the folder, so a fresh clone starts without samples. The songs below are marked [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) on Free Music Archive and need no credit (checked on 21.12.2026).

- **Hiking and nature:** by Komiku: [Fouler l'horizon](https://freemusicarchive.org/music/Komiku/Its_time_for_adventure_/Komiku_-_Its_time_for_adventure_-_01_Fouler_lhorizon/), [Champ de tournesol](https://freemusicarchive.org/music/Komiku/Its_time_for_adventure_/Komiku_-_Its_time_for_adventure_-_03_Champ_de_tournesol/), [Barque sur le lac](https://freemusicarchive.org/music/Komiku/Its_time_for_adventure_/Komiku_-_Its_time_for_adventure_-_04_Barque_sur_le_lac/), [La montagne](https://freemusicarchive.org/music/Komiku/Its_time_for_adventure_/Komiku_-_Its_time_for_adventure_-_07_La_montagne/), [De l'herbe sous les pieds](https://freemusicarchive.org/music/Komiku/Its_time_for_adventure_/Komiku_-_Its_time_for_adventure_-_09_De_lherbe_sous_les_pieds/) and [Down the river](https://freemusicarchive.org/music/Komiku/Its_time_for_adventure__vol_2/Komiku_-_Its_time_for_adventure_vol_2_-_05_Down_the_river/). By John Bartmann: [Epic Vista](https://freemusicarchive.org/music/John_Bartmann/making-soundtracks-is-easy/epic-vista-moving-orchestral-electronic-commercial-soundtrack-music/).
- **Lo-fi and relaxed:** by HoliznaCC0: [Bubbles](https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/bubbles-lofi-bright-relaxed/), [One Night In France](https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/one-night-in-france-lofi-nostalgic-chill/), [Spring At Last](https://freemusicarchive.org/music/holiznacc0/spring-at-last-lofi-tape/spring-at-last/) and [Tokyo Sunset](https://freemusicarchive.org/music/holiznacc0/public-domain-lofi/tokyo-sunset-lofi-peaceful-soft/).
- **Upbeat pop:** by HoliznaCC0: [Day Dreams](https://freemusicarchive.org/music/holiznacc0/power-pop/day-dreams/) and [Happy Dance](https://freemusicarchive.org/music/holiznacc0/power-pop/happy-dance-2/).

Press **Listen** below the chosen song to hear it alone while you move **Start song at**. Live playback, **Rendered preview** and exports use the same balance and repeats. In live playback the song follows the pictures and waits while a clip loads. Songs over 15 minutes play there in lower quality. TripCut releases the sound output about a second after the music stops, and pauses when you switch to another tab.

## Projects and privacy

TripCut autosaves under `Projects/<id>/`. Back up the entire folder, including hidden files. It contains `project.json`, the previous revision when available (`previous.json`), local media in `Media/`, editing previews in `Previews/` and any staged review import in `.import/`. Undo and redo retain up to 50 edits each. Removed clips, review decisions and GPS data can persist in history or the previous revision. If an edit cannot be saved, TripCut says so and tries again every five seconds.

If `project.json` is damaged, **Projects** marks the trip as **Damaged** and offers **Restore** when the previous revision is readable. Your most recent edit may be missing. TripCut keeps the damaged file as `damaged-….json` in the project folder.

If an editing preview is missing, the project still opens. TripCut recreates previews of copied media from the project. Linked clips show a plain placeholder until Photos supplies a new preview. Copied originals in `Media/` are still required.

**Projects → Save a copy** preserves links to Photos. Back up the Photos library separately for linked originals. If another tab saves a newer revision, save your changes as a copy to keep both versions.

Choose **Projects → Delete** and confirm to move the entire saved project folder, including its draft and copied media, to the Mac’s Trash. Other projects and originals in Photos stay intact. To restore a project, use **Put Back** in Finder’s Trash or move the folder back into TripCut/Projects, then reopen Projects.

The editor runs on your Mac. Photos may download media from iCloud and Apple Maps requests online imagery. Use **Offline route** to draw the route without fetching backgrounds. The **Altitude** timeline requests the terrain tiles your route crosses, each a few kilometres wide, from Amazon Web Services. It sends no positions, times or media. TripCut keeps these tiles in the `Terrain` folder, which shows the areas you visited. You can delete it at any time. Check visible dates and locations before sharing an export.

## How it works

| Area | Entry points |
| --- | --- |
| Frontend | [Layout](index.html), [styles](web/styles.css) and [startup](web/app.ts). [Core](web/core.ts) holds editor state and API helpers. [Types](web/types.ts) and [dates](web/dates.ts) define shared formats. |
| Local services | [server.py](server.py) serves the Vite build and session API and runs FFmpeg. [hdr.py](hdr.py) converts HDR video to standard colour. [render_job.py](render_job.py) tracks and cancels renders. [music.py](music.py) mixes the song. [Media.swift](Media.swift) reads metadata, orients previews, requests MapKit snapshots and moves projects to Trash. |
| Photos | [Browser and direct imports](web/photos.ts), [Live Photo pairing](web/live-photo.ts) and the [PhotoKit browser](PhotosBrowser.swift) and [lookup helper](PhotosLookup.swift). |
| Review | [Grouping and import choices](web/triage.ts), [review grid](web/review.ts), [comparison rounds](web/comparison.ts), [side-by-side view](web/compare-view.ts) and [Photos album creation](web/review-album.ts). |
| Saving | [Review checkpoints](web/review-import.ts) prepare picks. [History](web/history.ts) and [project UI](web/projects.ts) apply the combined edit after [projects.py](projects.py) saves it with revision checks. |
| Route | [Route planning](web/route-plan.ts) and [route preview](web/route-review.ts) share [map geometry and cameras](web/map.ts) with playback. See [gestures](web/map-controls.ts), [distances and estimated positions](web/location.ts), [location adjustments](web/location-editor.ts), [GPS checks](web/gps-check.ts), [map editor](web/route-editor.ts) with its [draft](web/route-draft.ts) and [snapshot cache](web/snapshots.ts). |
| Editing | [Editor](web/editor.ts), [clips](web/clips.ts), [clip settings](web/clip-settings.ts), [capture times](web/capture-editor.ts), [shortcuts](web/shortcuts.ts), [music](web/music.ts), [live song player](web/music-player.ts), [chapters](web/chapters.ts), [editing timeline](web/timeline.ts) and [movie timeline](web/capture-bar.ts) with [altitude](web/altitude.ts) from [terrain tiles](terrain.py). |
| Playback | [Preview controls](web/preview.ts), [live playback](web/live-preview.ts) and [rendered previews and exports](web/render.ts) with [background PNG compression](web/png-encoder.ts). |

## Development

If using the optional local Node installation, run `export PATH="$PWD/.toolchain/bin:$PATH"` in your shell first. Run `npm ci` after cloning. Use `npm run check` for strict type checking and `npm run build` for a checked production build. Launch TripCut normally, then use `npm run dev` in another terminal for watched builds and reload the bookmarked page after changes. The watcher writes to `dist/` so local media and project requests always go through the Python server. For Python or Swift changes, wait for the project to save, stop the launcher with Ctrl+C and relaunch. Run `npm test` before committing.

Shared data contracts live in `web/types.ts`. Build output, dependencies, and the optional local Node runtime are excluded from Git.

## Regression tests

Run `npm test` or `bash tests/run.sh` after installing dependencies. The shell command also works with a local Node installation in `.toolchain/bin`. The suite type-checks the editor, compiles into a temporary directory, runs Node’s built-in test runner, and uses Python and FFmpeg to check portrait and landscape framing in previews and exports.

Enable the pre-push check once per clone with `git config --local core.hooksPath .githooks`. Git runs the suite against the commit at the tip of each branch being pushed, using the installed TypeScript compiler. A failure stops the push. Uncommitted edits stay out of these checks.

The tests use synthetic media, a controlled playback clock and recorded canvas drawing commands. They cover grouping, comparison rounds, import recovery, route animation, map coverage, timeline timing, seeking and agreement between live and rendered overlays. They run offline without opening saved trips. Use Safari and a sample export to check decoding, sound, Apple Maps imagery and FFmpeg output after changes to those integrations.

Run `python3 -B tests/live_photo_media.py` on macOS after launching once to check Live Photo storage, reopening, video frames and audio with FFmpeg and the compiled photo helper.

## Report a problem

Issues are public. Do not attach your own photos, videos, project files, exports or screenshots that show places or people. Remove locations, Photos identifiers and personal folder names from messages. Describe the steps instead, or recreate the problem with media you are happy to share.

## Licence

TripCut is available under the [MIT licence](LICENSE). The sample songs are not part of this repository and have [their own terms](#add-music).
