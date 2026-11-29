# B0. Notification preferences

- **PR title:** `feat(tasks): notification preferences`
- **Size:** S
- **Depends on:** none

## Goal
A per-member Settings card for notifications, starting with the "Household activity" switch that filters today's completion pushes.

## Scope
`NotificationPreference` table (one row per membership) and its Settings card. Quiet hours and "Task reminders" arrive with B4; recap columns with D3.

## Harvest
The `NotificationPreference` parts of the `…020000_task_reminders` migration and `NotificationPreferences.tsx` on #194. Split them out of the reminders migration.

## Acceptance
- Turning Household activity off stops completion pushes to that member only.
- Upgrade test: existing subscriptions default to on.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
