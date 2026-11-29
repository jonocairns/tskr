# Z. Docs and clean-up

- **PR title:** `docs(tasks): docs and clean-up`
- **Size:** S
- **Depends on:** everything above

Update README for reminders, recaps and integrations; remove `docs/plans/tasks-and-reminders/` once every ticket has shipped or been dropped; close the reference PRs and delete the reference branches.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
