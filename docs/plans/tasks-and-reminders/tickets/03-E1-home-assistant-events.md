# E1. Home Assistant event creates a task

- **PR title:** `feat(tasks): home Assistant event creates a task`
- **Size:** M
- **Depends on:** A2

## Goal
A Home Assistant automation posts an event and a task appears on To do.

## Scope
Credentials bound to household, shared item and optional assignee; digest-only storage; receipts for replay; `docs/home-assistant.md`.

## Harvest
#196 (`t3/tasks-home-assistant`, commit `7eec387`), about 800 lines. Imports only `assignedTaskCreation` and `lockAssignedTask`. Cherry-pick onto main after A2; expect conflicts only in the schema, i18n and AGENTS.md. Re-timestamp its migration.

## Acceptance
- Existing HA tests and e2e pass on main.
- AGENTS.md: the Home Assistant credentials and public bearer endpoint lines.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
