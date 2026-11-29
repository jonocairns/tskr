# A2. Quick add a personal one-off from To do

- **PR title:** `feat(tasks): quick add a personal one-off from To do`
- **Size:** M
- **Depends on:** 00

## Goal
Type a name on To do, press Add, and it appears on your own list. Done offers "Save to Quick log" for a completed one-off.

## Scope
- `QuickAddTask` on To do; always targets the signed-in user.
- Personal backing `PresetTask` (`showInQuickLog: false`, no order row); the owner can promote it to Quick log, keeping its ID.
- `createOneOffFromSharedPreset` for integrations (E1/E2 use it).
- Owns `useLogUndo` (A1 reuses it).
- The quick-log visibility migration plus its upgrade test.

## Harvest
`t3/quick-add-self-add` plus `0cdbfab` (both sit directly on main). Lift almost as-is, about 900 lines. AGENTS.md: the "To do self-add" line.

## Acceptance
- Added row appears in Yours with "Added to Yours · Undo".
- Saving to Quick log keeps the task's ID and history.
- Playwright: one quick-add flow.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
