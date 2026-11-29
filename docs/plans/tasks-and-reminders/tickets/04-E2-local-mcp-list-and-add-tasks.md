# E2. Local MCP: list and add tasks

- **PR title:** `feat(tasks): local MCP: list and add tasks`
- **Size:** M
- **Depends on:** A2

## Goal
A local MCP client can list To do and add tasks for the credential's member.

## Scope
Membership-bound credentials, `scripts/tskr-mcp.ts` (stdio), `docs/local-mcp.md`.

## Harvest
#197 (`t3/tasks-local-mcp`, commit `c3ab5f0`), about 1,100 lines. Until calendar repeats ship, drop the `refreshHouseholdTaskOccurrences` call from listing (add it back in C1a). Needs the `@modelcontextprotocol/server` dependency.

## Acceptance
- MCP tests and e2e pass on main.
- AGENTS.md: the MCP credential and listing lines.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
