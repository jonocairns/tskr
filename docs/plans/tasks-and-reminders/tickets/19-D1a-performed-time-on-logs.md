# D1a. Performed time on logs

- **PR title:** `refactor(tasks): performed time on logs`
- **Size:** S–M
- **Depends on:** none

## Goal
Logs can record when the work was done, separately from when it was submitted. Invisible while `performedAt` is null.

## Scope
`performedAt` column; cadence, capacity and Done read `getTaskPerformedAt(log)` (`performedAt ?? createdAt`); rewards and audit keep `createdAt`. Upgrade test.

## Harvest
#195 (`…040000_task_performed_at` and the read paths). AGENTS.md: the performed-time line.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
