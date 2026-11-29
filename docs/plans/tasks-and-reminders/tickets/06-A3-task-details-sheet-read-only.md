# A3. Task details sheet (read-only)

- **PR title:** `feat(tasks): task details sheet (read-only)`
- **Size:** S–M
- **Depends on:** A1

## Goal
Tapping a task name on To do or Manage opens a side sheet with what we know about the task. It becomes the home for editing in later tickets.

## Scope
- New `src/components/ui/Sheet.tsx` on `@radix-ui/react-dialog`: 480 px from the right on desktop, full height with a drag handle on mobile, pinned header and sticky footer. Focus starts on the `h2` and returns to the opener.
- Shows name, who, repeat summary, last completed; Remove for approvers.
- No editor and no discard dialog yet (B1 adds them).

## Harvest
`ui/Sheet.tsx` and the shell parts of `TaskTimingDetails.tsx` from `t3/task-details-ui`. Apply review findings 5 and 13 (see README).

## Acceptance
- Focus, Esc, backdrop and swipe close; focus returns to the row.
- Playwright: open and close from To do.

## Checks
`pnpm check`; the relevant Playwright spec on a unique `E2E_PORT`; Docker build and startup smoke when a migration or the worker changes. Add this ticket's AGENTS.md lines when it lands.
