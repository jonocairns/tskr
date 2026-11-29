# B2. "Shows on To do from…" for a one-off

- **PR title:** `feat(tasks): "Shows on To do from…" for a one-off`
- **Size:** S
- **Depends on:** B1

## Goal
Hide a task until it matters ("show the bins task from 18:00").

## Scope
`availableAt` column; a `DefaultableField` ("Now · default · Change"); eligibility respects the half-open window.

## Harvest
`DefaultableField` from `t3/task-details-ui`; the one-off branch of `withDefaultOpening`.

## Acceptance
- A task with a future Shows time is absent from To do until then and appears without a reload (live refresh).

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
