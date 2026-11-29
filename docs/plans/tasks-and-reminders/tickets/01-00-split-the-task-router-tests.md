# 00. Split the task router tests

- **PR title:** `test(tasks): split the task router tests`
- **Size:** S
- **Depends on:** none

## Goal
Later tickets add their own test files instead of growing `tests/assignedTasksRouter.test.ts`. On the stack it grew by about 3,400 lines covering schedules, reminders, the push ledger, late logging and rotations, which made every harvest harder.

## Scope
- Move shared helpers (household, members, tasks, logs, clock) into a fixture module under `tests/`.
- Split the existing router tests by area. No behaviour change.
- Fixtures build timing through helpers, not by writing columns such as `atLocal` directly, so parked columns can stay out.

## Acceptance
- `pnpm check` passes with the same test count.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
