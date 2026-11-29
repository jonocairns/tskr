# C3. Reminders on repeats

- **PR title:** `feat(tasks): reminders on repeats`
- **Size:** S–M
- **Depends on:** B4, C1a

Deadline reminder on the series, the "If no one's assigned, remind…" recipient for Open turns, and a per-turn override. Reach warnings for the rotation (approvers only). Reference `ux-spec.md` §5.3 and §5.5.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
