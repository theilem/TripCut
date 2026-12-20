# TripCut development

Start with `git status -sb`. Preserve unrelated edits. Read [README.md](README.md) for setup and the module map, then [plans/roadmap.md](plans/roadmap.md) for current status. The roadmap is a backlog of options. Follow the user's current request.

## Preferences and constraints

- Use metric units, DD.MM.YYYY, a 24-hour clock and Monday-first calendars in the UI, documentation and replies. Keep ISO dates in storage and API requests.
- Keep TripCut local to macOS and Safari at [127.0.0.1:8747](http://127.0.0.1:8747/). Use the existing launcher and session API. Vite builds the frontend. Python serves it.
- Keep Photos access read-only. Link by default, copy originals on request and fetch high-quality sources for export. Use synthetic fixtures. Keep projects, personal media, identifiers, GPS, credentials, caches and build products out of Git.
- Preserve older projects, autosave, conflict checks and undo/redo. Commit reviewed picks and route together after preparation. Keep the draft recoverable until the save succeeds.
- Share timing and route geometry across live preview, rendered preview and export. Extra GPS fixes add no clips, time, pins or camera stops.

## Verify and ship

1. Run relevant checks. Use `npm run build` for frontend changes and `npm test` for regression coverage. See [testing](README.md#regression-tests) for macOS media checks. Restart the launcher for Python or Swift changes. Report any unverified Safari or real-library behaviour.
2. Stage only intended files, review `git diff --cached` and run `git diff --cached --check`. Make one descriptive commit per completed change.
3. Unless the user directs otherwise, automatically commit and push successful features and fixes to the matching branch on the verified private origin `git@github.com:theilem/TripCut.git` (normally `main`). Never force-push or bypass the pre-push checks.
4. Compare `git rev-parse HEAD` with `git ls-remote origin refs/heads/<branch>`. Report checks and link the verified GitHub commit, or explain any failure.
