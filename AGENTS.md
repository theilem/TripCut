# TripCut development

## User preferences

Always use metric units and European formatting in TripCut, documentation and replies. Use day-first dates (DD.MM.YYYY), a 24-hour clock and Monday-first calendars. Keep stored dates and API data in ISO format.

## Development workflow

After each successful feature or bug fix, verify the change, commit it, and push it to the private GitHub repository at `git@github.com:theilem/TripCut.git`. This is the standing workflow unless the user gives different instructions.

- Inspect the working tree first. Keep unrelated user changes intact and out of the commit.
- Run checks relevant to the change. Review the staged diff and run `git diff --cached --check`.
- Stage only the intended source, tests and documentation. Keep saved projects, personal media, generated binaries, credentials and local caches out of Git.
- Use one descriptive commit per completed change. Push the current branch to its matching branch on the verified origin, normally `main`. Never force-push.
- Confirm the remote branch points to the local commit. Report the checks and commit link, or explain any verification or push failure.
