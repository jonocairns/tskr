# B5. Reminder on a flexible task

- **PR title:** `feat(tasks): reminder on a flexible task`
- **Size:** S
- **Depends on:** B4

## Goal
"Remind me on Sunday at 18:00 if it's not done this week" for flexible (weekly/monthly) tasks.

## Scope
`cycleDay` / `cycleTime` reminder settings with the shared `WeekdayPicker`; one delivery per recipient per cycle; suppressed once the cycle's target is met.

## Reference
`ux-spec.md` §5.4.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
