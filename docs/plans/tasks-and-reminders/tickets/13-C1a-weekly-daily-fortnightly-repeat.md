# C1a. Weekly, daily or fortnightly repeat with a fixed person

- **PR title:** `feat(tasks): weekly, daily or fortnightly repeat with a fixed person`
- **Size:** L
- **Depends on:** B1, B2

## Goal
"Put the bins out, every Wednesday by 07:00, on To do from the evening before."

## Scope
- Four Repeat chips on a dated task; the first due date sets the weekday. Due is required for a repeat.
- `TaskSchedule` and a single `TaskScheduleVersion`; turns generated as rows keyed by `(occurrenceScheduleId, schedulePosition)`, materialized under `lockAssignedTask` on page load (`refreshHouseholdTaskOccurrences`).
- A derived `expiresAt` on each turn: it closes at the next opening, but never before its own due (`getDefaultOccurrenceCutoff`).
- Every `AssignedTask` consumer handles the row kinds: To do, Manage, Quick log matching, Done, the dashboard board, reminders.
- Remove archives the source and its turns.
- Fixed person or Open (S1). No editing yet: remove and recreate.
- Add `refreshHouseholdTaskOccurrences` back to MCP listing if E2 shipped.
- Extend `isUntimedRecapTask` if D3 shipped first.

## Out of scope
Monthly (C1c), editing (C1b), skip/move (C1d/C1e), turns (C2), quarterly and yearly (drop them from `TASK_SCHEDULE_INTERVALS`).

## Harvest
Rewrite by subtraction from `taskSchedules.ts` on `t3/task-details-server` (never #194: it still has the cut-short live turn and double-turn bugs). The algorithms in `taskSchedule.ts`, materialization and the guard lift; tests are re-derived into their own file. The series editor is new. AGENTS.md: the calendar schedule and materialization lines.

## Acceptance
- Weekly bins in about seven taps from To do.
- Turns appear and close correctly across a DST change.
- Upgrade test; Playwright for creating a weekly repeat.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
