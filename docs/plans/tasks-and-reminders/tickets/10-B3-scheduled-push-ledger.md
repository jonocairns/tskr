# B3. Scheduled push ledger

- **PR title:** `chore(tasks): scheduled push ledger`
- **Size:** M
- **Depends on:** B0

## Goal
The delivery machinery reminders and recaps need, landed and tested on its own with nothing switched on.

## Scope
- Delivery, item and device tables in **one** create migration with per-device `retryAt` (fold `…020000` and `…021000`; the retry backfill and its upgrade test become unnecessary).
- `claimScheduledPush` / `sendClaimedScheduledPush` with an injected `PushSender`, claim under the SQLite write lock, commit before Web Push, seal interrupted attempts, per-device retry within the useful window.
- Its own test file.
- No worker start and no Dockerfile environment variable yet.

## Harvest
`scheduledPush.ts` and `push.ts` whole from `t3/task-details-server` (not #194). Extract their tests out of the router test file. AGENTS.md: the scheduled push lines.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
