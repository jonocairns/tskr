# C4. Turn a flexible task into a calendar repeat

- **PR title:** `feat(tasks): turn a flexible task into a calendar repeat`
- **Size:** S–M
- **Depends on:** C1a

`cadenceEndsAt` ends the flexible eligibility while its row and history stay linked; the first repeat is encoded as position 0. "Start now" (S6) makes this week's already-open turn the first one; an explicit one-off reminder is not copied. Reference `ux-spec.md` §4.2.3 and §10.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
