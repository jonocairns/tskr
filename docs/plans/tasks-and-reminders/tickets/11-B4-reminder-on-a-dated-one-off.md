# B4. Reminder on a dated one-off

- **PR title:** `feat(tasks): reminder on a dated one-off`
- **Size:** M–L
- **Depends on:** B1, B3

## Goal
"Remind me 30 minutes before" on a task with a due time, sent as a push.

## Scope
- Reminder presets with the actual send time shown ("30 minutes before · today at 19:30"); suggested reminder left off until tapped.
- "Task reminders" opt-in in Settings, quiet hours, and the device state ("This phone can get notifications").
- Reach warning when the recipient has reminders off or no device (other members' flags visible to approvers only).
- Worker loop (`startTaskReminderWorker`), `instrumentation.ts`, `TSKR_SCHEDULED_PUSH_WORKER=1` in Docker, the `public/sw.js` click fix, and a Docker worker smoke run.

Split the presets UI into its own ticket if this passes 1,500 lines.

## Harvest
Server from `t3/task-details-server` (`taskReminderSettings.ts`, `taskReminderRunner.ts`, S2 reach flags). The presets UI is new: don't ship the old `TaskReminderFields` select. Reference `ux-spec.md` §5.1, §5.5, §6.10. Apply review finding 7.

## Acceptance
- A reminder fires once per device at the right minute, is skipped in quiet hours, and is suppressed when the task is already done (including a pending completion).
- Docker smoke run sends one reminder.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
