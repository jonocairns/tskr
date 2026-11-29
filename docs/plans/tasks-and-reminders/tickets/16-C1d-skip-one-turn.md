# C1d. Skip one turn

- **PR title:** `feat(tasks): skip one turn`
- **Size:** S
- **Depends on:** C1b

Skip a single turn from "Just [date]"; the skip is a tombstone and can't be undone. Disabled while there are unsaved edits; confirmation focuses "Keep it". Reference mockup 05b.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
