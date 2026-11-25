# MCP access to tasks

**Depends on brief 1.** Use the [To do query](../../../src/lib/tasks/queries.ts), one-off creation helper, and [household permissions](../../../src/server/trpc.ts). Start with listing and creation for an MCP client the household actually uses.

## Implement

- Expose `list_tasks` and `add_task` with explicit input schemas and task links in the results. Match human permissions. Listing requires household membership. Self-add follows the existing personal task grant, and assigning to others or Open requires approver rights. Use the same board derivation and the same one-off write path as the app.
- For a local prototype, use a configured local MCP process that calls narrow Tskr API operations with a revocable credential scoped to the permitted household operations. Check membership and role on every call. If hosted access is requested, pick the target client first and use its supported MCP authentication flow tied to the user’s Tskr identity. Keep event credentials from Home Assistant scoped to their particular integration.
- Prefer selecting a shared task or creating a list-only one-off using brief 1. Add calendar timing to the tool only after the schedule API is available and the client flow calls for it.

## Acceptance checks

- A real client can list eligible tasks and add an authorized one-off that appears in To do. An outdated credential or membership cannot access a household. A read credential cannot create anything, and a self-add user cannot assign work to another member.
- Tool calls return a link the member can open in Tskr. Household scope, status, points, and completion semantics match the browser flow.
