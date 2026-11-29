# D2. "Did it earlier" matching calendar turns

- **PR title:** `feat(tasks): "Did it earlier" matching calendar turns`
- **Size:** M
- **Depends on:** C1a, D1b

Match a late log to the turn whose window contains the performed instant (`resolveAssignedTaskCompletion`); the browser echoes the preview's occurrence ID, assignee and timestamp; a conflict asks for a fresh match. Use the submission time as `assigneeAt` while materializing at the performed time. Harvest from #195; AGENTS.md: the late-logging lines.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
