# Home Assistant task creation

**Depends on brief 1.** Use its one-off creation helper and the [existing shared-item validation](../../../src/server/routers/assignedTasks.ts). The integration starts with creating a task from a preselected household item.

## Implement

- Let an approver configure an integration for one household and shared task, with Open or a named assignee. Issue a revocable credential scoped to that integration. Store only a credential digest and keep credentials out of request logs. Derive the household and task from saved configuration and validate the active item and assignee at creation.
- Add a POST with an external event ID. In one transaction, validate current configuration, deduplicate by integration and event ID, and create the one-off. Return the existing task on a retry even if someone already completed it. A second cycle with a different event ID creates a second task.
- Include an example Home Assistant `rest_command` with the credential in `secrets.yaml`, a washer state change after sustained idle, and a stable event ID per completed run. Home Assistant owns detection. The task enters the normal To do and completion flow.

## Acceptance checks

- A configured event adds one Open task. Concurrent delivery and replay produce the same task ID. A new cycle produces a different task. Completing the task credits the person who did it.
- A revoked credential, archived item, or invalid household membership cannot write. Verify the scenario with a simulated event and the standard Tasks view.
