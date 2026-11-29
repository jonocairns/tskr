# C1e. Move one turn

- **PR title:** `feat(tasks): move one turn`
- **Size:** S–M
- **Depends on:** C1b

Move a single turn's due date or time; the move updates its window in place and shows "(moved from ~~Wed 2 Dec~~)". Warn when it lands on the same day as another turn. Reference mockup 05a.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
