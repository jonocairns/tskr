# Late logging

**Depends on brief 2.** Start with [PointLog](../../../prisma/schema.prisma), [preset completion](../../../src/server/presetCompletion.ts), the [logs router](../../../src/server/routers/logs.ts), and [task capacity](../../../src/server/assignedTaskState.ts).

## Implement

- Offer **Did it earlier** in Quick log and task completion. Now stays the default. Store when the work was performed separately from when it was submitted. Existing task completion records may use `createdAt` as their performed time fallback.
- Use performed time for task eligibility, flexible cadence, and the date in Done. Keep submission and approval timestamps for history. Changing task completion dates must preserve reward claim dates, accounting, and points approval behavior.
- For a late completion, bind to the eligible past occurrence or cadence in the household time zone. A late record can credit an occurrence that was actionable when the work happened. Require a valid past time and reject a future time. When several scheduled occurrences plausibly match a late Quick log, let the member select the occurrence or log it as extra work.
- Run late writes, reverts and resubmissions through the normal capacity transaction. Resubmission keeps the original performed time and occurrence. A pending or approved completion against an older occurrence never fills a later occurrence or clears its reminder.

## Acceptance checks

- Logging Monday that a task was done Sunday records it in Sunday’s Done history and Sunday’s cadence. Monday’s work remains actionable. Audit history records Monday as the submission time.
- A full historical target rejects another targeted completion. Approval, reversal, and resubmission preserve occurrence identity. Current Quick log matching and old data continue to work. Test a backdated completion across the household week boundary.
