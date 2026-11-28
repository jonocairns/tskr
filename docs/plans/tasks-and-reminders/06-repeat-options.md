# Rotating assignees and repeat after completion

> **Deferred:** repeat after completion is not part of this release. Rotation shipped; the repeat after completion implementation is preserved on branch `t3/tasks-reminders-full-5693b3e`.

Implement the two options independently. **Rotation depends on brief 2. Repeat after completion also depends on brief 5.** Both use the shared occurrence identity and board eligibility from the scheduling work.

## Rotation

- Offer an ordered rotation under **Assign to** on a recurring calendar schedule. Resolve assignees per occurrence from a stable position in the series. Advancing the calendar advances the turn even when someone misses theirs.
- Allow an approver to reassign one occurrence. A one-occurrence edit overrides that assignment while the following occurrence follows the series order. Resolve the reminder recipient from the occurrence and current opt-in. When a member leaves, choose from current members, or make the task Open when nobody remains.
- Check two turns, a missed turn, a one-off reassignment, and a membership removal. The task enters the right group, its reminder follows the current eligible recipient, and historical turns retain their original provenance.

## Repeat after completion

- Offer **After completion** under Repeat. For “change the sheets every two weeks,” anchor the next occurrence to the recorded performed date and use the household calendar for the interval. Materialize one successor even when a completion is submitted late or processed twice.
- Treat a qualifying pending completion as fulfilling its occurrence under the existing capacity rules. If a completion is rejected or reverted, regenerate eligibility and adjust an unstarted successor transactionally. Preserve already recorded work and its links when reconciling the series.
- Check a Tuesday completion logged on Wednesday, a pending completion that is later rejected, a retry, and a reverse after a successor already has recorded work. Confirm the next due date and stable completion links.
