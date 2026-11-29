# B1. Due date and time on a one-off

- **PR title:** `feat(tasks): due date and time on a one-off`
- **Size:** M
- **Depends on:** A3

## Goal
"Clean the oven by 20:00 tonight" in a few taps.

## Scope
- Shared `DayPicker` (Today · Tomorrow · the next five days · Other date…), `TimeSelect` chips with per-field suggestions (Any time = 23:59; past times hidden when Today is chosen), `ChipRadioGroup`.
- The sheet becomes editable for a one-off's Due: one Save, discard dialog on every exit with edits.
- One column: `dueAt`. Rows show "Due tomorrow at 07:00"; overdue styling.
- Errors use `TASK_TIMING_*` codes and `getErrorMessage`.

## Out of scope
Planned time, opening, closing time (parked), repeats.

## Harvest
Pickers, `taskPickers.ts` and their tests from `t3/task-details-ui` (tip `aef6b52`). Rewrite the server side small: the one-off branch of `planTimingEdit` is about ten lines. Write a new editor of roughly 300 lines rather than trimming `TaskOccurrenceEditor` (1,216 lines). Apply review findings 1, 6 and 10.

## Acceptance
- Deadline tonight: open, Today, 20:00, Save.
- Untouched timing is re-sent byte-identical.
- Upgrade test for the migration; Playwright for the deadline flow.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
