# A1. Two-line To do rows with inline Done and Undo

- **PR title:** `feat(tasks): two-line To do rows with inline Done and Undo`
- **Size:** S–M
- **Depends on:** A2 (for `useLogUndo`)

## Goal
To do rows are easy to scan, and ticking one off is undoable in place.

## Scope
- Line 1: the task name as a real button (opens details once A3 lands). Line 2: at most two facts that exist today (whose turn or Open, points, progress); never start a line with a separator; approval state shown once.
- Tick-off turns the row into "Done · +3 pts · Undo"; focus moves to Undo, then to the next row's name when the row collapses; a polite live region announces it.
- 44 px targets on mobile.

This is new UI, not a harvest. Later tickets add their own facts (due time in B1, turn in C2).

## Reference
`ux-spec.md` §6.1 (mockups 01, 01b).

## Acceptance
- No third line at 390 px.
- Keyboard and screen-reader flow as above; Playwright covers tick-off and Undo.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
