# C2. Take turns (rotations)

- **PR title:** `feat(tasks): take turns (rotations)`
- **Size:** M
- **Depends on:** C1b

## Goal
"Sarah, then Liam, then Maya" on a repeat.

## Scope
- Ordered membership IDs and an anchor on each version; the list is shown and submitted next person first (`rotationNextIndex`), so edits never give anyone two turns in a row; a cyclic shift starting at the next person is unchanged.
- Preview of the next three turns and a two-in-a-row warning.
- Departed members are skipped; former members are removed from an edited list.
- Who on a single turn: Follow the turns / Open / a person (`occurrenceAssignee`).
- Row facts gain "Liam's turn".

## Harvest
`taskRotations.ts`, the rotation migration, S1a and next-first continuity from `t3/task-details-server`. Reference mockup 04f. Apply review finding 3.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
