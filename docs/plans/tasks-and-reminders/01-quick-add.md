# Quick add and completion

**Depends on current main.** Start with [Tasks](../../../src/app/[householdId]/tasks/page.tsx), [AssignTaskCard](../../../src/components/AssignTaskCard.tsx), [AssignedTaskTable](../../../src/components/AssignedTaskTable.tsx), and the [assigned tasks router](../../../src/server/routers/assignedTasks.ts).

## Implement

- Put **Add task** on To do. “Fold the towels” and Enter creates a personal, untimed one-off. Suggest reusable tasks by name, with an option to use the typed name. An approver can continue creating tasks for other people and the household through the existing shared flow.
- Allow household members to add their own one-offs with the normal default points and approval rules. Keep role enforcement server-side. Changing another person’s workload or adding to Open uses the existing approver permissions.
- Keep a typed one-off out of Quick log until the user chooses **Save to Quick log**. Use the existing permissions for personal and shared Quick log items. Prefer an additive visibility flag on the backing task item with existing rows visible by default. Check the Quick log picker, the Manage picker, order rows, and the `logs.create` lookup so the visibility rule is consistent. Keep the backing item and assignment creation atomic. Reuse `presetInput.ts` for existing fields.
- Give the board completion flow the same short **Undo** as Quick log through `logs.updateStatus`. Keep confirmation when completing another member’s task and credit the member who actually did the work. Surface pending approval with current app semantics.
- Leave a reusable server entry point for creating a one-off from an existing shared item. The router handles browser authorization, and a later integration can supply its own authorized actor and reuse the transactional write.

## Acceptance checks

- A member can add a new one-off from To do, see it under **Yours**, complete it, find it in **Done**, and undo it. Typing a name while viewing another member still creates for the signed-in user.
- A direct mutation cannot use self-add to assign another member, create an Open task, choose privileged approval settings, or bypass household membership.
- An ad hoc title stays out of Quick log until explicitly saved there. Adding an existing shared item keeps its existing Quick log matching. An upgrade keeps the current items visible and historical completions linked.
- The migration stays scoped to the changed task data. Use the existing cadence and archive regression coverage and add a browser flow for add, complete, and undo.
