# Tasks and reminders implementation plan

Make **To do** the list people work from and use **Quick log** for work they have already done. Adding a task takes a name. Assignment, timing, repeat, and reminder options live in task details. **Done** remains the history of recorded work.

Each brief is sized as a separate PR and includes its starting points and acceptance checks. The schedule and push settings are proposals for implementation.

| Brief | Can start after | Result |
| --- | --- | --- |
| [1. Quick add and completion](01-quick-add.md) | Current main | Build a list from To do, complete a task, and undo it. |
| [2. Timed tasks and calendar schedules](02-timed-tasks.md) | 1 | Add At and By times, schedule recurring occurrences, and edit one occurrence. |
| [3. Individual task reminders](03-task-reminders.md) | 2 | Try a reliable, opt-in bins reminder using the existing push delivery. |
| [4. Daily and weekly recaps](04-recaps.md) | 3 | Offer one optional summary of unfinished untimed work. |
| [5. Late logging](05-late-logging.md) | 2 | Give work done earlier credit in the right occurrence and period. |
| [6. Rotations and repeat after completion](06-repeat-options.md) | 2 for rotation, 5 for repeat after completion | Add rotating ownership. Repeat after completion (intervals anchored to when the work was done) is deferred and preserved on branch `t3/tasks-reminders-full-5693b3e`. |
| [7. Home Assistant](07-home-assistant.md) | 1 | Create one Open task per washer cycle through a household-approved webhook. |
| [8. MCP access](08-mcp.md) | 1 | Let an MCP client list tasks and create one-off tasks through household permissions. |

Start with briefs 1–3 as the first release path. Brief 7 can run alongside 2–3 once the quick-add creation helper lands. After 2, late logging and rotation can start alongside reminders. Brief 4 can use the reminder delivery and preferences from 3. MCP can start with an existing shared task and use timing from 2 later if it is useful. Merge schema migrations in dependency order and rebase the affected downstream work before running upgrade checks.

Brief 1 owns the board and one-off creation. Brief 2 owns recurrence and task eligibility. Brief 3 owns scheduled delivery and personal notification preferences. Briefs 4–8 should consume those entry points. Keep task placement by **Yours**, **Open**, and **Everyone else’s**. The selected member and Open stay visible in the member view. Order timed tasks within their existing groups by urgency.

## Shared decisions

- Hold task availability, deadline, and reminder time separately. “Put the bins out” can appear Tuesday at 6 pm, remind the chosen person at 8 pm if still open, and be due Wednesday at 7 am.
- Flexible calendar targets such as “vacuum twice this week” keep their existing progress. Exact calendar schedules give each occurrence its own identity so it can be moved, skipped, or completed on its own.
- Treat pending and approved completions as consuming task capacity. For task writes, use the existing SQLite write-lock and transaction rules. A matching Quick log completion and a completion from To do go through the same eligibility and completion logic.
- New reminders and recaps start **Off**. The person receiving a push controls whether reminders reach them. Existing household activity subscriptions retain their current behavior until the recipient changes that preference.
- Keep active board queries, historical logs, archive behavior, points, and approvals working through upgrades. Use household calendar boundaries for task timing and use the existing relative time formatting for user-facing labels.

## Integration check

Run `pnpm check` on every implementation PR. Use a few core Playwright flows from [AGENTS.md](../../../AGENTS.md) where they catch a browser regression. For the first release, exercise quick add and undo, a one-occurrence reschedule, and one grouped push deep link. Confirm that a pending completion through Quick log suppresses the bins reminder and that the worker recovers on the default Docker deployment after a restart. See the [current Tasks hub](../tasks-hub.md) for existing behavior.
