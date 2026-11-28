# Timed tasks and calendar schedules

**Depends on brief 1.** Start with the [task schema](../../../prisma/schema.prisma), [calendar targets](../../../src/lib/assignedTasks.ts), and [board entry builder](../../../src/lib/dashboard/assigned.ts).

## Implement

- Add optional timing to a one-off and a calendar schedule. **At** describes the intended time. **By** describes the deadline. **Show on To do** sets the earliest visibility and eligibility. An ordinary one-off stays actionable after its deadline. An explicitly expiring job, such as a past pickup, ends at its configured cutoff.
- Store a calendar schedule separately from the task occurrence it generates. Prefer using `AssignedTask` for the actionable occurrence so existing completion and log links can be reused. Give each generated occurrence a stable key based on its original place in the schedule. Moving that occurrence keeps its key. Use transactional uniqueness for materialization across refreshes, retries, and multiple processes.
- Resolve calendar times in the household time zone. When a clock change skips the configured local time, use the first valid time after the gap. When a time occurs twice, use the earlier instant and keep one occurrence.
- Keep current daily, weekly, fortnightly, and other flexible targets on the existing cadence model. A schedule added to an existing repeat takes effect from the next cycle by default so current-cycle progress still counts. A scheduled calendar edit supports **This occurrence** and **Entire series**. A skipped occurrence stays skipped on regeneration.
- Use one eligibility calculation for the dashboard, To do, direct completion, and Quick log matching. Future and expired occurrences cannot consume capacity through a direct request. For actionable tasks, share the existing transactional completion rules. Sort timed tasks by urgency within their ownership group.
- In task details, show the next occurrence and its visibility and due times. Return enough server-derived schedule information for the reminder preview in brief 3 to use the same calculations.

## Acceptance checks

- An Open bins task appears Tuesday at 6 pm and is due Wednesday at 7 am in the household time zone. Moving one occurrence to Thursday preserves the next Wednesday pickup. Skipping a pickup produces no actionable task for that occurrence.
- A one-off parcel drop-off is actionable after its deadline. An expired pickup cannot be completed or matched from Quick log. A late record of work actually done during that pickup’s window is covered by brief 5.
- Existing flexible tasks preserve their progress and full qualifying history. Tests cover an upgrade, both household time boundary and daylight-saving cases, and idempotent generation when two callers discover the same occurrence.
