# C1c. Monthly repeats

- **PR title:** `feat(tasks): monthly repeats`
- **Size:** M
- **Depends on:** C1a

## Goal
"Pay rent on the 1st by 09:00."

## Scope
Month arithmetic with clamping, `preserveSeriesAnchor` on same-date edits, the S3 template for an accurate month-end preview. Shows must be the same day as Due for month-based repeats (avoids drift).

## Reference
`ux-spec.md` §4.2.4.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
