# Tasks and reminders: shippable tickets

This replaces one large stack of changes with small tickets. Each ships to main by itself, as one PR, and leaves the app coherent even if nothing after it ships.

## Why
The first attempt built eight features as a four-PR stack (#194–#197, about 12,000 lines including tests), then started a UX redesign on top (about 5,000 more so far, with 6,000–8,000 still to go). Together that would have grown `src/` (about 30,000 lines) by half for one feature area. The work is reviewed and largely sound, so these tickets **harvest** it in small slices instead of starting over.

## Ground rules
- **One concept per ticket.** The stack carried the whole timing model in every slice (planned time, due, opening, closing time, moves, skips, versions). Start with Due; add the rest only when needed.
- **Each ticket ships its finished UI.** No placeholder forms to redesign later. Design passes stay inside the ticket's scope; new ideas become new tickets.
- **Harvest from the tip.** Take server code from `t3/task-details-server` and UI from `t3/task-details-ui`, never from #194: #194's `taskSchedules.ts` still cuts a live turn short when a repeat changes and can give someone two turns in a row after a rotation edit.
- **Carry the invariant with the code.** Each ticket adds its own AGENTS.md lines (drafted on the reference branches) and `TASK_*` appErrorCodes (production turns BAD_REQUEST messages into "Invalid request").
- **SQLite.** Take `lockAssignedTask` before any reads. Each migration gets a fresh timestamp and an upgrade test, and touches the older upgrade tests where they stage migrations.
- **Tests in their own files** (ticket 00). Keep Playwright to a few core flows; the stack added seven specs.
- **Invisible tickets** (00, B3, D1a) use `test`/`chore`/`refactor` titles so they don't cut a release.
- **Process.** Opus implements; a separate reviewer per PR; Fable for second opinions.

## Order
A2, B0, D1a and the E tickets (after A2) can run in parallel with the main line.

| # | Ticket | Type | Size | Depends on |
|---|---|---|---|---|
| 1 | [00. Split the task router tests](tickets/01-00-split-the-task-router-tests.md) | `test` | S | none |
| 2 | [A2. Quick add a personal one-off from To do](tickets/02-A2-quick-add.md) | `feat` | M | 00 |
| 3 | [E1. Home Assistant event creates a task](tickets/03-E1-home-assistant-events.md) | `feat` | M | A2 |
| 4 | [E2. Local MCP: list and add tasks](tickets/04-E2-local-mcp-list-and-add-tasks.md) | `feat` | M | A2 |
| 5 | [A1. Two-line To do rows with inline Done and Undo](tickets/05-A1-two-line-to-do-rows.md) | `feat` | S–M | A2 (for `useLogUndo`) |
| 6 | [A3. Task details sheet (read-only)](tickets/06-A3-task-details-sheet-read-only.md) | `feat` | S–M | A1 |
| 7 | [B1. Due date and time on a one-off](tickets/07-B1-due-date-and-time-on-a-one-off.md) | `feat` | M | A3 |
| 8 | [B2. "Shows on To do from…" for a one-off](tickets/08-B2-shows-on-to-do-from.md) | `feat` | S | B1 |
| 9 | [B0. Notification preferences](tickets/09-B0-notification-preferences.md) | `feat` | S | none |
| 10 | [B3. Scheduled push ledger](tickets/10-B3-scheduled-push-ledger.md) | `chore` | M | B0 |
| 11 | [B4. Reminder on a dated one-off](tickets/11-B4-reminder-on-a-dated-one-off.md) | `feat` | M–L | B1, B3 |
| 12 | [B5. Reminder on a flexible task](tickets/12-B5-reminder-on-a-flexible-task.md) | `feat` | S | B4 |
| 13 | [C1a. Weekly, daily or fortnightly repeat with a fixed person](tickets/13-C1a-weekly-daily-fortnightly-repeat.md) | `feat` | L | B1, B2 |
| 14 | [C1b. Edit a repeat from the next turn](tickets/14-C1b-edit-a-repeat-from-the-next-turn.md) | `feat` | M | C1a |
| 15 | [C1c. Monthly repeats](tickets/15-C1c-monthly-repeats.md) | `feat` | M | C1a |
| 16 | [C1d. Skip one turn](tickets/16-C1d-skip-one-turn.md) | `feat` | S | C1b |
| 17 | [C1e. Move one turn](tickets/17-C1e-move-one-turn.md) | `feat` | S–M | C1b |
| 18 | [C2. Take turns (rotations)](tickets/18-C2-take-turns-rotations.md) | `feat` | M | C1b |
| 19 | [D1a. Performed time on logs](tickets/19-D1a-performed-time-on-logs.md) | `refactor` | S–M | none |
| 20 | [D1b. "Did it earlier"](tickets/20-D1b-did-it-earlier.md) | `feat` | M | A3, D1a |
| 21 | [C3. Reminders on repeats](tickets/21-C3-reminders-on-repeats.md) | `feat` | S–M | B4, C1a |
| 22 | [C4. Turn a flexible task into a calendar repeat](tickets/22-C4-flexible-to-calendar-repeat.md) | `feat` | S–M | C1a |
| 23 | [D2. "Did it earlier" matching calendar turns](tickets/23-D2-late-logging-calendar-turns.md) | `feat` | M | C1a, D1b |
| 24 | [D3. Daily or weekly recap push](tickets/24-D3-daily-or-weekly-recap-push.md) | `feat` | M | B3 |
| 25 | [Z. Docs and clean-up](tickets/25-Z-docs-and-clean-up.md) | `docs` | S | everything above |

Sizes: S ≈ under 500 changed lines including tests, M ≈ 500–1,500, L ≈ 1,500+.

## Reference branches
Keep these until ticket Z. Nothing needs rewriting from memory: the code, tests and AGENTS.md lines are all there.

| Branch | Head | What it holds |
|---|---|---|
| `t3/tasks-reminders-integration` (#194) | `f925321` | Quick add, timed tasks, calendar schedules, reminders, rotations |
| `t3/tasks-late-logging-recaps` (#195) | `da564dc` | Late logging, recaps |
| `t3/tasks-home-assistant` (#196) | `7eec387` | Home Assistant events |
| `t3/tasks-local-mcp` (#197) | `c3ab5f0` | Local MCP |
| `t3/task-details-server` | `b3134b0` | Server support for the redesign (S1–S7, live-turn guard, review fixes), on top of #197 |
| `t3/task-details-ui` | `aef6b52` | Sheet, pickers, one-off and single-turn editor, on top of the server branch |
| `tasks-ux-mockups` (orphan) | – | The round-4 HTML mockups and PNG renders referenced by `ux-spec.md` |

`ux-spec.md` is the round-4 UX spec (scored 9/10 by four critics). Treat it as a reference for copy and interaction, not a scope: each ticket takes only the sections it names.

## Review findings still open on `t3/task-details-ui`
Apply each in the ticket that harvests the code.
1. `DayPicker` Other date… commits on every keystroke; commit on blur or Enter (B1).
2. The header falls back to the series default on an Open turn (C2).
3. "Follow the turns" names the current override instead of the rotation's person (C2).
4. Repeat chips navigate away and drop the draft (C1a builds the real editor).
5. `Sheet` scroll anchoring re-applies after the member scrolls (A3).
6. No date leaves Shows and Planned showing values that the save drops; unfinished choices save as null silently (B1).
7. A reminder suggestion stores minutes against 23:59 and goes stale when the due time changes (B4).
8. Footer errors truncate at 390 px; missing Try again, Reload and changed-elsewhere recovery (B1).
9. The details query isn't invalidated after Complete (A3 or B1).
10. `shortWhen` without a time renders "12:undefined AM"; Enter in date inputs submits; Today keeps a past due time; double-click double-submits (B1).
11. A one-off with any log can no longer be made to repeat (C1a).
12. A doer's own logged one-off shows "Only approvers…" instead of the lock reason (B1).
13. Duplicate `id` when Complete is disabled (A3).

## Parked
Not tickets until there's a real need.
- Planned time ("At") and an explicit closing time. Safe to park: the columns are nullable and can be added later with `ADD COLUMN`.
- A doer editing their own one-off's timing (mockup 03e).
- Repeat after completion.
- Quarterly and yearly repeats.

## Open question
Re-timestamping migrations is safe only if no deployed database has run an image built from the stack branches. Check before ticket B0.
