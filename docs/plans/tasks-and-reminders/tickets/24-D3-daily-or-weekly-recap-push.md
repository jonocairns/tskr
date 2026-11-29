# D3. Daily or weekly recap push

- **PR title:** `feat(tasks): daily or weekly recap push`
- **Size:** M
- **Depends on:** B3

## Goal
A morning or weekly push listing tasks that have no due date, schedule or reminder.

## Scope
Recap columns on `NotificationPreference` (`ALTER TABLE`), the recap settings group (frequency, day, time, time zone), period keys by local date, worker integration.

`isUntimedRecapTask` must know every timing field that exists when it ships; any B/C ticket landing later extends it.

## Harvest
#195 (`…030000_task_recaps`, the recap runner). Reference `ux-spec.md` §6.10.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
