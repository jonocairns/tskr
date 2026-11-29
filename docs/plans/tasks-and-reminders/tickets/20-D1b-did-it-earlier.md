# D1b. "Did it earlier"

- **PR title:** `feat(tasks): "Did it earlier"`
- **Size:** M
- **Depends on:** A3, D1a

## Goal
"I did the dishes yesterday at 20:00" from To do or Quick log.

## Scope
- Bottom sheet with a backwards DayPicker and TimeSelect (future times hidden), defaulting to the matched turn's due time.
- Past-instant validation; DST fold asks which 02:30 (no preselection); gaps rejected.
- Flexible tasks only until D2.

## Harvest
Server checks from #195 (`getPerformedAtOptions`); the sheet is new (reference `ux-spec.md` §6.9, mockups 09a–09c).

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
