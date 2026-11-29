# C1b. Edit a repeat from the next turn

- **PR title:** `feat(tasks): edit a repeat from the next turn`
- **Size:** M
- **Depends on:** C1a

## Goal
Change a repeat's day, time or interval without disturbing the turn that's live now.

## Scope
- A new version from the next position; an identical save keeps the existing versions.
- The live predecessor (S7) never closes before its due (`max(revised next opening, dueAt)`), with `revisedExpiresAt` from the server driving the banner: "Liam's turn tomorrow stays as it is, and stays on To do until Wed 9 Dec, 18:00."
- "Just [date]" versus "All upcoming" scope switch in the sheet.
- `SERIES_CHANGED` recovery ("Update and review").

## Harvest
`t3/task-details-server` (S7, guard, `revisedExpiresAt`). Reference `ux-spec.md` §4.2.3 and mockups 04e/04g.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
