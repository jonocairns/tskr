# Tskr tasks and reminders: UX pass, round 4 (final)

This is the lead interaction design spec. Code references are to `5693b3e`.

- **Mockups:** `mockups/`, starting at `index.html`.
- **Renders:** `png/`. Each mockup has `*-desktop.png` (1280 px) and `*-mobile.png` (390 px at 2x). Two sheets also have `*-mobile-viewport.png`, a single 844 px screen that shows the pinned header and footer.
- **Status:** reference for copy and interaction only. Scope lives in the GitHub issues under the "Tasks and reminders: shippable tickets" parent issue.

**Example data used on every screen.** The mock "now" is **Tuesday 1 December 2026, 19:10, Pacific/Auckland**. The household is **Kauri Street**. Members in join order:

- **Sarah:** approver, signed in. Task reminders on; this phone is set up.
- **Liam:** doer. Task reminders **off**.
- **Maya:** doer. Task reminders on, with one device.

| Task | Setup | State now |
|---|---|---|
| Put the bins out | Every Wednesday, due by 07:00. Shows the day before from 18:00. Takes turns: Liam → Maya → Sarah. Reminder: the evening before at 20:00 (660 min). 3 pts. | Liam's turn for Wed 2 Dec has been on To do since 18:00. Next turns: Maya on Wed 9 Dec, Sarah on Wed 16 Dec, Liam on Wed 23 Dec. |
| Feed the cat | Every day, due by 18:00. Takes turns: Sarah → Liam → Maya. 3 pts. | Today is Sarah's turn, overdue. Yesterday was Liam's. Fri 27 Nov was Liam's. Maya's Thu 26 Nov turn was **moved to Fri 27 Nov, due 12:00**. |
| Washing | Open one-off, due tonight at 20:00. Reminder 30 min before (DEADLINE 30), to Sarah. 3 pts. | On To do. |
| Vacuum the lounge | Sarah's, 2 times a week (flexible). Reminder Friday 18:00 (CYCLE 5). 6 pts. | 1 of 2 done. The week resets on Mon 7 Dec. |
| Water the plants | Maya's, weekly (flexible). 3 pts. | Awaiting approval, done by Maya. |
| Put the recycling out | Sarah's, every second Wednesday, due by 07:00. Shows the day before from 18:00. | Next due Wed 9 Dec, so it appears in Sarah's **Coming up**. |
| Clean the fridge | Maya's, every month on the 31st, any time that day. 6 pts. | Next due Thu 31 Dec. |
| Clean the oven | Sarah's one-off, just added through quick add. 3 pts. | Used for the one-off and deadline walkthrough. |
| Tidy my room | **Liam's** one-off, quick-added by Liam (a doer). 3 pts. | Used for the doer's own one-off editor (03e). |
| Put the glass out | **Walkthrough only.** New tonight from quick add, given a due date of tomorrow 07:00, then set to repeat every week. | Used for the bins-night tap count and the before/after block-order page (12), so the existing bins task stays consistent. |

---

## 0. Changes since round 2

| # | Round-2 must-fix | Change | Where |
|---|---|---|---|
| 1 | Floor from S7, checked on every repeat edit | The floor now comes only from **S7** `series.predecessor` (`dueAt`, `intendedAt`, `hasExplicitExpiry`, `hasLogs`, `occurrenceOverridden`, assignee). The `details.occurrence` fallback is removed. The floor is checked on **every** All upcoming edit (day rule, interval, Shows, Due time). A breach shows as a field error with a fix, or as a disabled Starting chip, never as a silent save. When the live turn's Planned = Due, the next opening must be strictly after it. Opening from Coming up works the same way, because S7 doesn't depend on which row opened the sheet. | §4.2.3, 04g, 06-C2 |
| 2 | Converting a flexible task | `floor = max(now, F, cadenceEndsAt)`. **Invariant:** the chosen Starting chip is always sent as position 0, with opening ≥ floor. The server's cutoff (`now`, or `periodEnd` for flexible) is ≤ that opening, so `firstPosition` stays 0 and a new rotation anchors at 0 (`taskSchedules.ts:791-799`, `:828`). The preview's first person is the person who gets the turn. Vacuum → Every Thursday defaults to Thu 10 Dec. Thu 3 Dec is disabled with "This week's target still counts until it resets on Monday". | §4.2.3, 08c |
| 3 | S1 implementation notes | §8 now lists the exact server changes: no early return for a Who-only change, the preview uses the new default, `changesDetailsOnly` includes the assignee, and flexible scope writes the assignee. | §8 |
| 4 | Starting default defined once | **The default is the candidate whose due is closest to the current next due (`series.local.by`).** Ties go to the earlier one. The chips always add "first available" when it differs. A new repeat or a flexible conversion takes the first allowed candidate. 04c, 04e and 04g show this in their help text. | §4.2.3 |
| 5 | Exactly one day-rule row | Repeat is now an interval row plus **one** day-rule row, which changes with the interval: weekdays for weekly and fortnightly, day of month for monthly, none for daily. On Doesn't repeat, the weekday row is labelled "Or repeat every week on…", which keeps the one-tap weekly shortcut. | §4.2.1, 04c, 04d |
| 6 | Suggestions that work now | A suggestion is offered only if it is in the future, after the task shows, and valid for the interval (no "evening before" for month-based repeats). The evening-before suggestion needs Shows on or before 20:00 the day before. The Shows suggestion applies only to new repeats, or when Due goes from empty to a time before 10:00. It never changes a stored value. | §5.1, §4.2.5 |
| 7 | Mobile rows are really two lines | Mobile shows at most 2 meta items on one line. Only the last item truncates, with an ellipsis. No line starts with a separator. The approval pill is removed, so approval state appears once ("Awaiting approval · Maya"). Copy is shortened ("Overdue since 18:00"). | §6.1, 01 |
| 8 | Evening deadlines and per-field times | Each field supplies its own suggestions to the one TimeSelect (table in §3). When Today is chosen, past times are hidden, not greyed. At 19:10 Due offers Any time · 20:00 · 21:00 · 22:00 · Other time…. Quiet hours and the recap time use the compact variant of the same component. | §3, 03b, 10 |
| 9 | Focus after state changes, visible focus | On tick-off, focus moves to **Undo Feed the cat**. When the row collapses, focus moves to the next row's name. The polite live region is in the markup. A `:focus-visible` 2 px #fafafa ring with a 2 px offset (19:1 against the background) applies to every interactive element, including `label:has(input:focus-visible)` for chips. It is rendered in 01b (Undo) and 03b (a chip). Weekday names are sr-only text inside each chip, not `aria-label`. | §7, 01b, 03b |
| 10 | Mobile footer | Skip moved into the body, as a "Skip this turn" section at the end. The footer holds only status, Cancel and Save, on one line, and is `position: sticky; bottom: 0`. `05a-mobile-viewport.png` shows it pinned. | §2.3, 05a, 05b |
| 11 | Complete in the header | Hidden in All upcoming. On a turn it reads **Complete Wed 2 Dec**; on a one-off, **Complete**. When disabled by edits, it is `aria-disabled` and `aria-describedby` points at the visible line under the header, "Save or cancel your changes to complete". | §2.1, 05a |
| 12 | Reminders-off warning everywhere | The warning appears wherever a reminder can go to someone who won't get it. That covers 04a, 04b (setup), 04e, 04f, 05a (when relevant), 07a and the presets board. It uses S2's `taskRemindersEnabled` **and** the new `hasPushDevice` ("Maya hasn't set up notifications on any device"). | §5.5 |

**Should-fix items also done:**

- **Collapsing a field:** the label is now "Hide options" (with chevron), consistently. **Use default** appears only on suggested or custom values. The More options summary is hidden while it's expanded.
- **Accepted suggestions:** they show as a short "Added · Undo".
- **04e:** the Next badge follows the draft (Thu 10 Dec). The banner reads "Liam's turn tomorrow isn't affected."
- **Open turns:** "If a turn is Open, remind…" appears on every repeat. When Who is Open with no recipient, it is flagged.
- **Settings:** a "Saved" status sits next to the control that changed. Other time… commits on blur. Weekday chips sit on a 7-column grid.
- **Late logging:** on mobile it is a bottom sheet. Stored times sort in order.
- **Doers:** Liam's To do is mocked with the own-filter default (01c).
- **Density:** there is more space between blocks, and hiding past times removes most chips.
- **Data:** the moved turn is due 12:00 everywhere. The walkthrough uses a separate task ("Put the glass out"), and no "Walkthrough" text appears in the UI. The 03b text isn't clipped.

## 0b. Final polish

| # | Item | Change |
|---|---|---|
| 1 | S6 guardrail wording | §8 S6 now tests **position 0's encoded timing**: opening ≤ now < due. The source one-off needs no `dueAt`, so "Put the glass out", which has no due date, qualifies. §4.2.3 says the floor doesn't apply to the This week chip. |
| 2 | Floor rules for implementers | §4.2.3 adds five rules: the check is strict when F comes from `intendedAt`; it's skipped when timing is byte-identical; it's rechecked against `Date.now()` at Save for new and converted repeats; `hasLogs` means any log (`_count.logs`); and a Who-only preview compares against `next.position`. |
| 3 | AGENTS.md | §8 flags that AGENTS.md needs updating at implementation time: an open predecessor now closes at `max(nextOpening, dueAt)`. |
| 4 | Complete on a turn that hasn't opened | Hidden when the sheet opens on a Coming up turn that isn't on To do yet. The owner line says when it shows (§2.1). |
| 5 | Shorter interval | Moving an existing repeat to a shorter interval (weekly → daily, for example) defaults to the **first available** date (§4.2.3, 04g). |
| 6 | 03d banner | "Tonight's Washing stays on To do as the first one (due 20:00). Then every Tuesday, from Tue 8 Dec." The new-row and set-time reminder notes are secondary text. |
| 7 | "If a turn is Open, remind…" | Shown only when it can matter: Who is Open, the fixed person has left, or a turn is set to Open. Hidden for Take turns and for a current fixed person. A stored recipient is kept untouched (§5.5). |
| 8 | 04g severity | The reminder problem doesn't block Save, so it's amber in both the summary and the field, and keeps its fix button. |
| 9 | Sub-labels | 12 px above "Or repeat every week on", "On" and "Starting". |
| 10 | Starting chip copy | "replaces Wed 9 Dec" (and "replaces Wed 2 Dec" and so on). |
| 11 | Mobile sheet header | Complete sits on the title row next to ×. On mobile its visible text is "Complete", and its accessible name keeps the date ("Complete Wed 2 Dec"). The disabled reason appears on tap or focus. The header is one row shorter. |
| 12 | Late-logging times | The suggestions add 21:00. |
| 13 | Next 3 for a fixed person | "Sarah · Thu 10, 17, 24 Dec". |
| 14 | Live regions | Log it success, the turn-conflict refresh, reminder saves and turning reminders on each have specified announcements (§7.8). They are in the 07a and 09 markup. |
| 15 | One-off order (optional) | **Chosen: Due comes before Repeat on one-offs.** Due is the main control, and putting it first means a stray weekday tap is less likely than dimming would make it. Repeats keep Repeat first, because their Due is only a time. Tap counts are unchanged. |

## 0c. Round 4 (fresh critique)

| # | Item | Change | Where |
|---|---|---|---|
| B1 | Doer editing their own one-off | New role column **Doer, own one-off** (`canEditOwnTaskTiming`): Due, Shows on To do, More options and Reminder. No Who and no Repeat, because `canCreateSeries` needs an approver. Rendered as Liam on "Tidy my room" (03e). For doers, the quick-add nudge reads "Add a due date or reminder →". | §2.2, 03e, 01c |
| B2 | Default scope by entry point | A **To do or Coming up row opens Just [date]**. **Manage opens All upcoming.** The 04 mockups are now shown opened from Manage; the 05 mockups from To do. A turn that hasn't opened yet (Coming up) opens Just [date], without Complete. | §2.1, 04*, 05* |
| B3 | One block order, no reflow | Every task type and role uses one order: **Summary · Due · Repeat · Who · Shows on To do · More options · Reminder · Skip**. Blocks that aren't relevant are hidden, never moved. Everything a repeat adds (Take turns, the turn list, the Next line) appears at or below the Repeat block, so nothing above the tapped chip changes size. The summary card can grow, so the sheet body anchors scroll to the last-tapped control. Making something repeat announces politely: "Repeats every Wednesday, starting tomorrow." Page 12 shows the glass task before and after tapping Every week, with the same order. | §2.2, 12 |
| C1 | Planned time | Hidden until it has a value. More options shows Closes plus a link, "Add a planned time". | §4.1, §4.2.5 |
| C2 | Starting | **Removed as a separate concept.** A repeat's first (or next) date **is its Due date**. New repeats and one-offs use the same DayPicker. Existing repeats show "**Next due** Wed 9 Dec · Change" as a DefaultableField. The chips appear only after Change, with "first available" and "replaces Wed 9 Dec" labels and disabled reasons. The weekday or day of month comes from that date, so there's no day-rule row either. | §4.2.1, §4.2.3 |
| C3 | Repeat chips | One chip row for every task: **Doesn't repeat · Every day · Every week · Other repeat…**. Other repeat opens Every 2 weeks · Every month · Every 3 months · Every year. "Every week" reads "Every Wednesday" once a Wednesday date is chosen. The weekday shortcut row is gone (see the tap-count trade in §9). | §4.2.1 |
| C4 | Open recipient | One control and one phrase everywhere: "**If no one's assigned, remind** [Sarah (you) ▾]". It shows only when someone could be unassigned. | §5.5 |
| N1 | "Turn" vocabulary | "Turn" is used only for rotations. "If no one's assigned, remind…"; the Skip button reads "Skip Wed 9 Dec" under a plain "Skip" heading; late logging's extra-work option reads "Log as extra work". Fixed-person and Open labels say "Friday's one", not "Friday's turn". | §5.5, §6.4, §6.9 |
| N2 | 04e banner | "Liam's turn tomorrow stays as it is, and stays on To do until Wed 9 Dec, 18:00." | §6.3 |
| N3 | Insider copy | Removed "It becomes a new weekly task row" and "Tasks with a date aren't in recaps" from task details. The lock copy now reads "Liam has already marked this one done, so its time can't change (even if that's undone). To change future weeks, use All upcoming." | §6.2, §6.4 |
| N4 | Labels | The list in the summary is always "**Next**", with up to 3 dates. A fixed person reads "Sarah · Thu 10, 24 Dec, 7 Jan"; a rotation gives one line per person. INHERIT uses the interval's noun ("Same as every day" on daily repeats). §6.1 now matches the "drop the whole item" rule. | §4.4, §5.3, §6.1 |
| N5 | Mobile clock icon | The mobile button reads "**Earlier**" with the clock icon (a 44 px tall pill). | §6.1, 01 |
| N6 | Disabled options in radio groups | Unavailable radios use the native **`disabled`** attribute, so arrow keys skip them. Each reason stays visible inside its chip and is also listed in the fieldset's description (`aria-describedby`), so screen readers hear why. | §7.7 |
| N7 | Density | Repeat chips go from 13 to 4, and the Starting and day-rule rows are removed. Planned time is hidden by default and the recipient row is often absent. A repeat sheet drops from about 29 chips to about 16 on mobile. | – |
| N8 | Flexible target | **Accepted limitation:** the flexible target (for example "2 times a week") stays editable only in Manage. The sheet says "Change the target in Manage". | §6.7 |
| N9 | Approve on To do | **Out of scope:** approving from the "Awaiting approval · Maya" row remains a Done-tab or approvals task. | §6.1 |
| N10 | Settings grouping | The recap's day, time, Include Open tasks and time-zone line sit in an indented group that appears only when Recap isn't Off. Quiet hours say "Uses Auckland time." | §6.10, 10 |

**Concept count** (distinct things an approver can meet in the task sheet)

| | Concepts | Count |
|---|---|---|
| Round 3 final | Summary · scope switch · Who · turn list · Repeat interval chips · weekday shortcut row · day-rule row · Starting chips · Due day · Due time · Shows on To do · More options · Planned time · Closes · Reminder · reminder suggestion · "Send to" recipient · "If a turn is Open" recipient · Skip · Complete | **20** |
| Round 4 | Summary · scope switch · Who · turn list · Repeat chips · Due day (also the first or next date of a repeat) · Due time · Shows on To do · More options · Closes · Reminder · reminder suggestion · recipient · Skip · Complete | **15** (Planned time appears only when it's in use) |

## 0d. Round 4 final polish

| # | Item | Change |
|---|---|---|
| 1 | DayPicker covers all 7 weekdays | It shows **Today · Tue**, **Tomorrow · Wed**, Thu 3, Fri 4, Sat 5, Sun 6, **Mon 7**, then Other date…. Every weekday is one tap away, so a weekly task takes 7 taps whatever day it's set up on. On mobile the chips wrap onto 3 rows (§3). |
| 2 | Changing an existing repeat's weekday | For weekly and fortnightly repeats, **Next due · Change** shows one chip per weekday: the date for that weekday closest to the current next due, all within one interval of it. Example: Mon 7 · Tue 8 · **Wed 9 · current** · Thu 10 · Fri 11 · Sat 12 · Sun 13, with the help text "Each one replaces Wed 9 Dec." "First available" and disabled dates with reasons are kept. To push a turn out by a week, use Skip, not a later date. Repeat on an existing repeat gains one line, "The day comes from Next due · **Change day**", which opens that field. 04c and 04e use these chips. |
| 3 | Page 12 / 04b reflow | The disabled chip keeps its plain label, "No date". Its reason goes only in the fieldset description and the announcement. Complete stays in the header on both sides, so the header height doesn't change. The "Tapped. Nothing above this changed." text is removed from the UI and moved into the spec note. |
| 4 | Label drift | The weekly chip always follows the Due date: "Every Thursday" in 04e, and in 04g, where the daily repeat's next due is Thu 3 Dec. Fortnightly reads "Every 2 weeks (Thursdays)". "Use the current date" becomes "**Keep Wed 9 Dec**". |
| 5 | Disabled Complete on mobile | A small visible caption "Save first" sits under the button, in the same header row. The description reference is kept. |
| 6 | Concept count | Restated honestly below. |
| 7 | Implementation notes | Added to §4.2.3 and §8. |
| 8 | Optional: Closes | **Chosen:** Closes works like Planned time. **More options is removed.** One line under Shows on To do offers two links, "**Add a planned time · Add a cutoff**". A stored value shows its field directly, with Remove. |

**Concept count, restated honestly** (distinct things an approver can meet in the sheet; "on demand" means behind an Add link)

| | Always or usually visible | On demand | Total |
|---|---|---|---|
| Round 3 final | 20 (incl. More options, Planned time, Closes) | – | **20** |
| Round 4 as built | 15: Summary · scope switch · Who · turn list · Repeat chips · Due day · Due time · **Next due sets the weekday** · Shows on To do · More options · Closes · Reminder · reminder suggestion · recipient · Skip (Complete in the header makes 16) | Planned time | **17** |
| Round 4 final | 14: More options is gone; Closes is on demand | Planned time, cutoff (Closes) | **16** |

---

## 1. Principles

1. **The sentence is the interface.** A live summary sits at the top, and the controls edit parts of that sentence.
2. **Pick, don't type.** Four shared pickers with field-specific suggestions. Typing is only for Other… and Custom….
3. **One deadline up front.** Due is the main control. Shows on To do is one DefaultableField line. Planned time and the cutoff (Closes) appear only via "Add…" links.
4. **Repeats are rules,** converted to the existing payload for the next position. Untouched timing is sent back byte-for-byte.
5. **Never surprise the live turn.** No edit can close, orphan or reassign the turn on To do now. This is enforced on the client from S7 and backed by a server guard.
6. **Only offer what works now.** Options and suggestions that are past, before the task shows or invalid for the interval are hidden (for time suggestions) or shown disabled with a reason (for options).
7. **Role-shaped.** Approvers edit; doers see a summary plus their own reminder.
8. **No silent failures.** Reminders that can't reach anyone are flagged where they're set.

Vocabulary: task, Open, Quick log, turn (rotations only), due, shows on To do, planned time, closes, reminder, repeat. The scope switch reads **Just Wed 2 Dec / All upcoming**.

---

## 2. Task details structure

### 2.1 Container

**Default scope by entry point.** A To do row or a Coming up row opens the sheet on **Just [date]**: the turn you tapped. Manage opens **All upcoming**. The scope switch stays at the top, and switching with edits uses the discard rule (§2.3).


- **Primitive:** a new `Sheet` built on `@radix-ui/react-dialog`. The repo has only AlertDialog.
- **Desktop:** slides in from the right, 480 px wide.
- **Mobile:** full height, with a drag handle.
- **Header (pinned):**
  - An `h2` with `tabindex=-1`, which receives initial focus.
  - An owner line.
  - **Complete** (see below).
  - **Close** (an icon button named "Close").
- **Complete button:**
  - Hidden in All upcoming and in the locked view.
  - Reads **Complete Wed 2 Dec** on a turn and **Complete** on a one-off or flexible task. On mobile it sits on the title row next to ×, and its visible text is "Complete". The accessible name keeps the date ("Complete Wed 2 Dec"), so the visible text is still part of the name.
  - **Hidden on a turn that hasn't opened yet** (opened from Coming up). The owner line says "Shows on Tue 8 Dec at 18:00".
  - With unsaved edits it is `aria-disabled` and references "Save or cancel your changes to complete" with `aria-describedby`. On desktop the reason is shown under the header. On mobile it appears as a small popover on tap or focus, so the pinned header stays one row.
- **Body:** scrolls.
- **Footer (pinned):** `position: sticky; bottom: 0`. It holds status, **Cancel** and **Save**, on one line at every width.

### 2.2 Blocks and the one order

**One order for every task type and role:** Summary · Due · Repeat · Who · Shows on To do · (Planned time · Cutoff, when added) · Reminder · Skip. A block that doesn't apply is hidden; no block ever moves.

| Block | Approver, one-off | Approver, repeat (All upcoming) | Approver, one turn (Just [date]) | **Doer, own one-off** | Doer, own turn | Doer, other |
|---|---|---|---|---|---|---|
| Header (name, owner line, Complete, ×) | ✓ | ✓ (no Complete) | ✓ | ✓ | ✓ | ✓ |
| Summary (live) | ✓ | ✓ + Next | ✓ | ✓ | ✓ (main content) | from row data |
| Scope switch | – | ✓ | ✓ | – | – | – |
| **Due** | DayPicker + TimeSelect | **Next due** (DefaultableField) + TimeSelect | DayPicker + TimeSelect | DayPicker + TimeSelect | in summary | in summary |
| **Repeat** | 4 chips | 4 chips | one line: "Every Wednesday · change in All upcoming" | – | – | – |
| **Who** (S1) | ✓ | ✓ + Take turns list | Follow the turns / Open / person | – | – | – |
| **Shows on To do** | ✓ | ✓ | ✓ | ✓ | – | – |
| **"Add a planned time · Add a cutoff"** links (fields show when set) | ✓ | ✓ | ✓ | ✓ | – | – |
| **Reminder** (+ recipient when needed) | ✓ | ✓ | ✓ | ✓ (to themselves) | **Your reminder for this one** | – |
| **Skip** | – | – | ✓ | – | – | – |
| Footer | status · Cancel · Save | same | same | same | Close / Save reminder | Close |

**No reflow during editing.**

- Anything a repeat adds (Take turns, the turn list, the reminder recipient for Open turns) sits at or below the Repeat block. Nothing above the chip you just tapped changes size, except the summary card.
- The sheet body keeps the last-tapped control at the same place on screen. Chromium and Firefox use native `overflow-anchor`. Safari needs a manual fix: measure the control's position before the update and restore the scroll position after.
- Making a task repeat announces politely: "Repeats every Wednesday, starting tomorrow."

Blocks are separated by 20 px and a hairline. Sub-labels have 12 px above them.

### 2.3 Save model and exits

- **One Save.** It sends one `saveTiming` call. `timing` is always included and byte-identical if untouched. `reminder`, `rotationMemberIds`, `defaultAssigneeMemberId` (S1), `occurrenceAssignee` and `startNow` (S6) are included only when used.
- **Footer status:** "No changes", "Unsaved changes", "Saving…", or the error.

| Exit | No edits | With edits |
|---|---|---|
| ×, Esc, backdrop, swipe-down, scope switch, in-sheet links, route change | Close or follow the link; focus returns to the row's name button (or the next row's, if that row has gone) | AlertDialog: "**Discard your changes?** Your edits to Put the bins out haven't been saved." [**Keep editing**] [Discard]. Focus starts on Keep editing; Esc keeps editing. |
| **Skip** (body) | An inline confirmation replaces the section, with focus on **Keep it** | The button is `aria-disabled`, with "Save or cancel your changes first" visible beneath it and referenced by `aria-describedby` |
| **Complete** (header) | Completes, closes the sheet, and focus goes to that row's **Undo** (§6.1) | Disabled, with the reason as in §2.1 |

---

## 3. Shared components

| Component | Behaviour | Payload |
|---|---|---|
| **DayPicker** | Radio chips: **No date** (where allowed) · **Today · Tue** · **Tomorrow · Wed** · Thu 3 · Fri 4 · Sat 5 · Sun 6 · **Mon 7** · **Other date…**. That is today plus the next six days, so all 7 weekdays are one tap away. The relative chips show their weekday too. On a 390 px screen this wraps onto 3 rows. Late logging runs backwards, with dates: Today · Yesterday · Sun 29 · … · Wed 25 · Other date…. Past days are absent, except in late logging. A stored date outside the list appears as an extra selected chip. | `YYYY-MM-DD` |
| **TimeSelect** | One component with two variants. **Chips** (default) shows the field's suggestions, then **Other time…**. **Compact** is a select button with the same list. **Today rule:** if the chosen day is today, suggestions earlier than now are *hidden*; for late logging, future ones are hidden. A stored time outside the list is inserted **in time order** as a selected chip. **Other time…** opens a native time input that commits on blur or Enter. | `HH:MM` (Any time → `23:59`) |
| **WeekdayPicker** | 7 radio chips on a 7-column grid, used **only** for the flexible reminder and the recap day (a repeat's weekday comes from its Due date). The visible text is "Wed" (`aria-hidden`), with the sr-only name "Wednesday". | ISO 1–7 |
| **DefaultableField** | Label, then the value in words with a *default* or *suggested* tag, then **Change**. Expanded, it shows the options and a **Hide options** button (chevron, `aria-expanded`). **Use default** appears only when the value is suggested or custom. | per field |

**TimeSelect suggestions by field.** These are the only per-field differences.

| Field | Suggestions (in order) |
|---|---|
| Due (one-off, turn, repeat) | Any time · 07:00 · 09:00 · 12:00 · 18:00 · 20:00 · 21:00 · 22:00 |
| Shows on To do "from…" | 06:00 · 12:00 · 17:00 · 18:00 · 19:00 · 20:00 |
| Planned time | 07:00 · 09:00 · 12:00 · 17:00 · 18:00 · 20:00 |
| Reminder "at…" (set time, CYCLE, Custom) | 08:00 · 09:00 · 12:00 · 18:00 · 19:00 · 20:00 · 21:00 |
| Recap time (compact) | 07:00 · 08:00 · 12:00 · 18:00 · 19:00 · 20:00 · 21:00 |
| Quiet hours From / Until (compact) | 21:00 · 22:00 · 23:00 · 06:00 · 07:00 · 08:00 |
| Late logging | the matched turn's due time first, then 07:00 · 09:00 · 12:00 · 18:00 · 20:00 · 21:00 |

**"Any time"** stores `T23:59`. The client formatter, in the zone of that turn or repeat, reads a 23:59 due as a day alone ("Due on Thursday"). When Today is chosen, Any time is shown only if 23:59 is still in the future.

---

## 4. Timing controls: presets and payload mapping

`L(d, t)` is `YYYY-MM-DDTHH:MM`. The order rules mirror `isValidTaskTiming`:

- show ≤ at ≤ by
- show ≤ by
- expires > show
- expires ≥ by
- expires > at (strict)

### 4.1 One-off (scope `occurrence`, unscheduled)

**Due → `by`**

| Choice | `by` |
|---|---|
| **No date** (default) | `null` |
| Day + Any time | `L(day, 23:59)` |
| Day + time | `L(day, t)` |

When the time is Any time, the reminder suggestion from §5.1 appears, if one is valid. Recap rules stay in Settings.

**Shows on To do (DefaultableField) → `show`**

| Option | `show` |
|---|---|
| **Now** (default) | `null` |
| From midnight on the due day | `L(date(by), 00:00)` |
| The day before from [time] | `L(date(by)−1, t)` |
| Other date… | any |

Options already past are shown disabled with "Already passed". The summary omits the default Shows.

**Planned time → `at`:** hidden until set. The link "**Add a planned time**" reveals: On the due day at [time] · Other date…, plus **Remove**. A stored `at` shows it straight away.

**Cutoff (Closes) → `expires`:** hidden until set. The link "**Add a cutoff**" reveals: When it's due (`= by`; disabled when Planned = Due or Shows = Due) · Other date…, plus **Remove cutoff**. The default (no field) means "stays until done" for a one-off and "when the next one shows" for a repeat.

### 4.2 Repeat (scope `series`)

#### 4.2.1 Repeat control (one chip row, every task)

| Chip | `interval` | Where the day comes from |
|---|---|---|
| **Doesn't repeat** | – | – |
| **Every day** | 1440 | first date = the Due date |
| **Every week** (reads "Every Wednesday" once a date is chosen) | 10080 | weekday of the Due date |
| **Other repeat…** → Every 2 weeks · Every month · Every 3 months · Every year | 20160 / 43200 / 129600 / 525600 | weekday and fortnight of the Due date / day of month / month and day |

- **No day-rule row.** The Due date sets the weekday, the day of month and the start. For the 31st, choose 31 Dec under Other date…; Repeat then reads "Every month on the 31st", with "In shorter months this moves to the last day of the month."
- **Repeat with no Due date:** the first valid date is chosen for you. That is today when it is still valid, otherwise the first valid day. It is tagged *suggested* in the Due block, and No date becomes `disabled` with the reason "A repeat needs a first date".
- **Changing the Due date** of an existing repeat changes its weekday or day of month. Repeat's label updates ("Every Thursday", "Every 2 weeks (Thursdays)").
- **On existing repeats** Repeat adds one line: "The day comes from Next due · **Change day**". Change day opens the Next due field and moves focus to its first chip. For daily repeats the line is omitted. For monthly repeats it reads "The day of the month comes from Next due · Change day".

#### 4.2.2 Model and encoding

The editor holds:

```
refDate
dueTime | null
show:    default | { dayOffset ≤ 0, time }
at:      null    | { dayOffset, time }
expires: default | { dayOffset ≥ 0, time }
```

- `refDate = date(by ?? at ?? show)` of `details.series.local` (the next position). This is the UI's reference day. The server's clamp anchor is `opensLocal`, which S3 exposes as `series.template.opensLocal`.
- **Payload:** `{ scope: "series", timing, interval, position: details.series.position }`.
- **Untouched rule:** identical strings, so the server keeps the existing versions.
- **Time-only edit on the same date:** goes through `preserveSeriesAnchor`.

#### 4.2.3 Floor, first date and the Next due default (single definitions)

**Live turn (S7, required).** `series.predecessor` is the open turn at `series.position − 1`, or null. Its fields are `dueAt`, `intendedAt`, `expiresAt`, `hasExplicitExpiry`, `hasLogs`, `occurrenceOverridden`, `assigneeMemberId` and `assigneeName`.

**F**

- F = `dueAt ?? intendedAt` of the predecessor, when it **will be revised**: not `hasExplicitExpiry`, not `hasLogs` and not `occurrenceOverridden`. This mirrors `replaceableOccurrenceWhere` (`taskSchedules.ts:76-82`).
- Otherwise F = −∞.

**Floor**

- Repeat: `floor = max(now, F)`.
- **Flexible conversion:** `floor = max(now, details.cadenceEndsAt)`.
- **One-off conversion:** `floor = now`. When the chosen first date's encoded opening is already ≤ now but its due is still ahead, S6 applies (`startNow`), and that date is exempt from the floor (§8 S6). Example: glass, due tomorrow 07:00, shows from 18:00 today.

**Validity.** The encoded next opening, `O = show`, or `L(dueDate, 00:00)` when Shows is the default, must satisfy:

- O ≥ floor;
- **O > floor** when F comes from `intendedAt`, or when the predecessor's `intendedAt` equals its `dueAt`.

The check runs on every All upcoming edit: Due date, Due time, Repeat and Shows. It also runs after "Update and review".

**Implementation rules**

- **Skipped when timing is byte-identical** to `details.series.local`, so Who-only and reminder-only saves still work on legacy repeats.
- **Rechecked at Save** against `Date.now()` for new and converted repeats.
  - If the chosen first date's opening has *just* passed but its due hasn't, Save switches to `startNow` (S6) automatically, with no prompt. The banner then reads "It's on To do now as the first one."
  - Otherwise: "That first date has passed. Pick again."
- **Non-S6 one-off conversion** (the first date opens in the future): the banner reads "Washing leaves To do now; the first one shows Wed 00:00." (the real opening, written relatively).
- **Auto-picked first date** (Repeat chosen with No date): the time defaults to **Any time** (23:59), so the save never hits `TASK_TIMING_NEEDS_TIME`.
- **Converting an overdue one-off:** its past Due date is replaced by the first valid date that matches the new rule, tagged *suggested*, with "Was due Mon 30 Nov" as the help text.
- **`hasLogs`** means any log on the row (`_count.logs`).
- **Who-only preview:** with no template, compare against `next.position`.

**Due date for repeats**

- **New repeat, or one-off conversion:** the same DayPicker as a one-off. Dates whose O breaks the floor (or whose due has passed) are `disabled`, with the reason shown inside the chip.
- **Existing repeat:** a DefaultableField, "**Next due** Wed 9 Dec · Change". Change opens:
  - **Weekly and fortnightly:** one chip per weekday, each the date for that weekday closest to the current next due, so all of them are within one interval of it. Example: Mon 7 · Tue 8 · **Wed 9 · current** · Thu 10 · Fri 11 · Sat 12 · Sun 13. Help text: "Each one replaces Wed 9 Dec." Picking a later week isn't offered; to push a turn out by a week, use Skip on that turn.
  - **Plus**, when it's earlier than these: the **first available** date ("Thu 3 Dec · first available"). Also any disabled date that would otherwise be offered, with its reason ("Wed 2 Dec · Liam's turn is still due tomorrow at 07:00").
  - **Daily, monthly, every 3 months, yearly:** the first available date, the current next due, the next two dates that match the rule, then Other date….
  - Other date… is always last.
- **Labels:** "current", "first available". The help line says what each one replaces, so chips stay short on mobile.

**Next due default** (when Repeat changes on an existing repeat)

- **Same or longer interval:** the candidate whose due is closest to the current next due (`series.local.by`), labelled "replaces Wed 9 Dec". Ties go to the earlier one. Wed→Thu gives Thu 10 Dec.
- **Shorter interval** (weekly → daily): the first available date. Weekly→daily gives Thu 3 Dec.
- The value is tagged *suggested*, with **Keep Wed 9 Dec** to revert.

**Breach caused by another field.** For example, bins → every day, due 05:00, first date Thu 3 Dec, then Shows → "The day before from 06:00". The error appears on Shows: "Liam's turn is due tomorrow at 07:00. Showing Thursday's from 06:00 would close his early." [Show from 07:00] [Make Fri 4 Dec the first]

**Encoding invariant.** The chosen date is encoded as position 0 for new and converted repeats, and as `series.position` for existing ones, with O ≥ floor (or S6). `firstPosition` isn't advanced, and a new rotation anchors at 0.

**Banner** (from the draft and S7):

- "Changes start with the one due **Thu 10 Dec** (Maya). Liam's turn tomorrow stays as it is."
- When F extends its cutoff: "Liam's turn tomorrow stays as it is, and stays on To do until Wed 9 Dec, 18:00."

**Warnings**

- "Two bin nights this week: Liam's on Wednesday and Maya's on Thursday."
- "Liam would do the bins twice in a row (tomorrow and Wed 9 Dec)."

#### 4.2.4 Interval bounds and month-based repeats

- **Bound.** Every later field must be ≤ `shortestDays` after the opening (1, 7, 14, 28, 89 or 365 days).
- **Monthly, every 3 months and yearly:**
  - Shows offers only "From midnight that day" or "That day from [time]".
  - Planned time is on the due day only.
  - Closes can be later.
  - Help text: "Monthly tasks show on the day they're due, so short months can't move the date."
  - Days 29–31 add the note "In shorter months this moves to the last day of the month."
- **Next line.** The summary shows up to 3 upcoming due dates ("Next: Maya · 31 Dec, 31 Jan, 28 Feb"), from `getTaskScheduleLocal` on `series.template` (S3) or on the draft. Repeat's label uses S3's anchor day ("on the 31st") even when the next date is clamped.
- **Legacy offset repeats** show **Custom: the day before from 18:00**, with an amber drift note.
- **Edits that would move a clamped opening date** are blocked, with: "Feb has no 31st, so this change would move the repeat to the 28th. Make the change after Sun 28 Feb."

#### 4.2.5 Fields (weekly, fortnightly, daily)

**Due → `by`**

| Option | `by` |
|---|---|
| TimeSelect (Due suggestions) | `L(refDate, t)` |
| Any time | `L(refDate, 23:59)` |
| No deadline (only with Planned time or a non-default Shows) | `null` |

**Shows on To do (DefaultableField) → `show`**

- **From midnight that day** (default). It reads "From midnight on the planned day" when Planned time is on an earlier day.
- That day from [time]
- The day before from [time]
- 2 days before / 3 days before / A week before, from [time]. Each is listed only within the bound.
- Custom…

**Suggested Shows.** Only for a **new repeat**, or when **Due goes from empty to a time before 10:00**, and only if Shows hasn't been touched.

- It is set to "The day before from 18:00", tagged *suggested*, with [Use default].
- It is never applied to a stored value.
- Daily repeats get it only if 18:00 the day before is ≤ 24 hours before the due time.

**Planned time:** hidden until set ("Add a planned time"); then That day at [time] · Custom · Remove.

**Closes:** When the next one shows (default) · When it's due · Custom (within the bound).

### 4.3 One scheduled turn (scope `occurrence`)

- **Due:** DayPicker centred on the turn, marked *planned*, plus TimeSelect.
- **Repeat:** one read-only line, "Every Wednesday · change in All upcoming", so the block order matches the other views.
  - A day that already has another turn of this repeat shows the warning "Maya's turn is also due Wed 9 Dec."
- **Shows on To do:** DefaultableField, default **As planned**. Its copy comes from `keepsOpening`:
  - "Already on To do since 18:00."
  - "Will show from midnight on Mon 30 Nov, because the new due time is before Tue 18:00."
  - "Will show from midnight on Thu 10 Dec, because the new time is after this one would have closed (Tue 8 Dec, 18:00)."
  - Encoded with `withDefaultOpening(timing, true, keptOpening)`.
- **Planned time, Closes:** DefaultableField, default As planned.
- **Skip:** the last body section, headed "Skip", with a button "Skip Wed 2 Dec" (§6.4).

### 4.4 Who (S1)

**Repeat.** A radio group of Open / Sarah (you) / Liam / Maya / Take turns.

| Choice | Payload |
|---|---|
| Open | `defaultAssigneeMemberId: null`, plus `rotationMemberIds: null` if it was rotating |
| A person | `defaultAssigneeMemberId: <id>`, plus `rotationMemberIds: null` if it was rotating |
| Take turns | `rotationMemberIds: [display order]` |

**Take turns list**

- **Order:** starts at `rotationNextIndex`, so the next person is on top. That row's badge follows the **draft's** first turn ("Next · Thu 10 Dec").
- **Row controls:** ↑, ↓ and × are 44 px buttons named "Move Maya up", "Move Maya down" and "Remove Maya from the turns". Members not in the list get "+ Add Liam".
- **Preview:** the summary's "Next" line (one line per person, up to 3) is computed on the client and confirmed by the preview.
- **Two in a row:** warns as in §4.2.3.
- **Default for a new Take turns:** current members in join order. With fewer than 2, Take turns is disabled with "Add another member to take turns".
- **Former members:** shown as "Former member · left the household. Their turns go to the next person." Any edit removes them, with "Removed former members from the list". With fewer than 2 left, Save is blocked: "Take turns needs at least two people."

**One-off and flexible.** The same group. On a one-off, Take turns is shown but `disabled`, with the reason "Needs a repeat" (it stays in place, so tapping Every week doesn't add a chip), using `defaultAssigneeMemberId` (S1).

**One turn.** Follow the turns (Liam) / Open / Sarah (you) / Liam / Maya.

| Choice | Payload, sent only when changed |
|---|---|
| Follow the turns | `occurrenceAssignee: null` |
| Open | `{ memberId: null }` |
| A person | `{ memberId }` |

This is shown only while `canReassign` is true.

---

## 5. Reminders

| Scope | Modes |
|---|---|
| One-off | OFF · EXPLICIT · DEADLINE |
| Turn | INHERIT · OFF · EXPLICIT · DEADLINE |
| All upcoming | OFF · DEADLINE |
| Flexible | OFF · EXPLICIT · CYCLE |

DEADLINE `minutes` is the **wall-clock** difference between `by` and the reminder time. On a DST night, that turn's real send time shifts by an hour, and the summary shows it.

### 5.1 Options and suggestions (with a due time)

Each option shows its resolved send time.

| Option | minutes | Listed when |
|---|---|---|
| **Off** (default) | – | always |
| 30 minutes before | 30 | due ≠ Any time |
| 1 hour before | 60 | due ≠ Any time |
| 2 hours before | 120 | due ≠ Any time |
| That morning at 08:00 | wall-clock | due ≥ 10:00 |
| That morning at 09:00 | wall-clock | Any time |
| At 20:00 that evening | wall-clock | Any time |
| The evening before at 20:00 | wall-clock (bins: 660) | not month-based, and Shows ≤ 20:00 the day before |
| At a set time… | EXPLICIT | not All upcoming |
| Custom… | | always |

- Options that fall before the task shows are disabled with "Before it shows on To do".
- Options already past are disabled with "Already passed".

**Suggestion chip (one, shown only while Reminder is Off).** The first option in this list that is **in the future and after the task shows**:

1. The evening before at 20:00 (repeats and turns only, when listed above)
2. That morning at 09:00 (Any time)
3. At 20:00 that evening (Any time)
4. 1 hour before
5. 30 minutes before

If none qualifies, no chip is shown.

| Example | Suggestion |
|---|---|
| Bins (due 07:00, shows 18:00 the day before) | **The evening before at 20:00** |
| Clean the oven, today at 20:00, now 19:10 | **30 minutes before** (1 hour before would be 19:00, already passed) |
| Monthly, any time | **That morning at 09:00** |

Tapping the chip sets the reminder. It then reads "**Added** · [Undo]", and Undo restores Off.

### 5.2 Without a due time

Off · Tomorrow at 09:00 · Pick a date and time…

All upcoming without a due time offers only Off, with "Add a due time to remind people each time."

### 5.3 One turn

| Option | Payload |
|---|---|
| **Same as every week · tonight 20:00** (default) | INHERIT. The noun follows the interval ("Same as every day", "every month"), and the value shows this turn's resolved time. |
| Off for this one | OFF |

The other options are as in 5.1. A help line under the select gives the detail: "The evening before at 20:00 · goes to Liam".

### 5.4 Flexible (CYCLE)

| Interval | Control | `day` |
|---|---|---|
| Daily | TimeSelect | 1 |
| Weekly | WeekdayPicker + TimeSelect | 1–7 |
| Fortnightly | "Week 1 (30 Nov – 6 Dec)" / "Week 2 (7 – 13 Dec)" + WeekdayPicker + TimeSelect | 1–14 |
| Monthly | day of month + TimeSelect | day; 29–31 show "Skipped in months without a 31st." |
| Every 3 months | "Day [n] of the quarter" | n |
| Yearly | a date | day of year, with a leap-year note |

Help text: "Only sends if this week's target isn't met yet."

### 5.5 Recipient and reach (S2)

| Situation | Line | Payload |
|---|---|---|
| Assigned | "Goes to Maya" | – |
| Takes turns | "Goes to whoever's turn it is" | – |
| **Someone could be unassigned** (Who is Open; a repeat's fixed person has left; or a turn is set to Open) | **One control everywhere:** "**If no one's assigned, remind** [Sarah (you) ▾]", a compact select that defaults to the signed-in member. Hidden otherwise; a stored recipient is kept untouched. With no recipient chosen it turns red: "Choose who to remind when no one's assigned." | `openRecipientMemberId` (task or series rule) |

**Reach warnings.** These are amber, inline under Reminder, wherever the reminder (or any rotation turn) targets the person:

- `taskRemindersEnabled` false: "**Liam has task reminders turned off**, so he won't get his turns' reminders. He can turn them on in Settings."
- Preference on but `hasPushDevice` false: "**Maya hasn't set up notifications on any device**, so she won't get this."
- **Yourself:** "Your task reminders are off." [**Turn on task reminders**] One tap saves the preference and, if this device isn't subscribed, runs the existing subscribe flow.

### 5.6 Stored values that match no preset

| Stored value | Shown as |
|---|---|
| A preset match | that preset |
| A wall-clock landing on :00 or :30 on the due day or the day before | "The day before at 21:00 (custom)" |
| Anything else | "Custom: 11 h 15 min before it's due" |
| EXPLICIT | "Wed 2 Dec at 20:00 (set time)" |
| CYCLE day beyond the interval | "Custom: day 9 of the cycle", with "This won't send, because the week has 7 days." |

The stored value is re-sent only if changed.

---

## 6. Surfaces and states (exact copy)

### 6.1 To do (01, 01b, 01c, 02a, 02b)

**Rows**

- Each row is an `li`.
- **Line 1:** the name as a `button`, stretched over the row, then "3 pts", then the actions:
  - **Desktop:** "Did it earlier" (ghost button with text) and **Complete**.
  - **Mobile:** an "**Earlier**" pill (clock icon plus text, 44 px tall) and a 44 px ✓ button. Their names are "Did Feed the cat earlier" and "Complete Feed the cat".
- **Line 2:** **one line, never wrapping.**
  - **Items:** desktop ≤ 3, mobile ≤ 2, in priority order: state · timing · owner (outside Yours) · repeat · your reminder · low priority.
  - **Overflow:** an item that doesn't fit is dropped whole (details has everything). Only an overlong first item truncates. The separator belongs to the item it precedes, so no line can start with "·".
- **Copy:**
  - "Overdue since 18:00" (amber, with an icon)
  - "Due tonight at 20:00"
  - "Due tomorrow at 07:00 · Liam's turn"
  - "Awaiting approval · Maya". This shows once; there's no pill. The actions area is empty for that row.

**Coming up.** A disclosure button "Coming up (1)". Expanded, it shows "Put the recycling out · shows on Tue 8 Dec at 18:00".

**Doers.** With no filter cookie set, doers default to their own filter (01c, Liam). Their quick-add nudge reads "Add a due date or reminder →".

**Out of scope:** approving from an "Awaiting approval" row. Approvals stay where they are today.

**Completing a task (01b)**

- Line 2 becomes "Done · +3 pts". The actions become **Undo** (named "Undo Feed the cat"). **Focus moves to Undo.**
- The polite live region announces "Feed the cat done. 3 points. Undo available."
- After 6 s (paused while hovered or focused), the row collapses, and focus moves to the next row's name button if focus was in the row.
- For approvals, "Sent for approval · Undo".

**Quick add.**

- Placeholder: "Add a task for yourself…".
- The new row is highlighted, with the link "Add a due date, repeat or reminder →".
- It doesn't re-sort for 6 s, or while hovered or focused.
- An "Added to Yours · Undo" status appears by the input.

### 6.2 One-off (03a, 03b, 03c, 03d, 03e)

**03a, empty:** "No due date · No reminder". The order is Due · Repeat · Who · Shows · (Add a planned time · Add a cutoff) · Reminder.

**03b, Clean the oven (5 taps):**

- Today.
- The time chips at 19:10 are Any time · 20:00 · 21:00 · 22:00 · Other time….
- Tap 20:00, then the suggested **30 minutes before**.

**03c, Washing (Open):**

- "Add a cutoff" has been tapped, so the Cutoff field shows (When it's due / Other date… / Remove cutoff). "Add a planned time" stays a link.
- The recipient line is "If no one's assigned, remind Sarah (you)".

**03d, Washing → Every Tuesday.** Due stays today at 20:00; tapping Every week makes it "Every Tuesday".

- Banner: "**Tonight's Washing stays on To do as the first one (due 20:00). Then every Tuesday, from Tue 8 Dec.**"
- Any EXPLICIT reminder doesn't carry over: "Your set-time reminder (tonight 19:45) won't repeat. Use 30 minutes before instead?" [Use it]

**03e, Liam's own one-off "Tidy my room" (doer):**

- Blocks: Due, Shows, the Add links, Reminder. No Who and no Repeat.
- Due tonight at 21:00. The suggested reminder is "30 minutes before".
- Because Liam's reminders are off: "Your task reminders are off, so this won't reach you." [Turn on task reminders]

### 6.3 Repeats (04a–04g, opened from Manage → All upcoming; 12 before and after)

**04a, bins untouched**

- Next due: Wed 9 Dec (Maya) · Change.
- Turn list, starting with the next person.
- Liam's reach warning.
- No recipient line.

**04b, glass, 7 taps** (§9): Due Tomorrow, 07:00, Every week ("Every Wednesday"), Take turns, the suggested reminder, Save. The first one is tomorrow (S6). Page 12 shows before and after.

**04c, recycling Wed→Thu, every 2 weeks**

- Next due → Change → **Thu 10 Dec · replaces Wed 9 Dec**.
- Repeat reads "Every 2 weeks (Thursdays)".
- Next: "Sarah · Thu 10, 24 Dec, 7 Jan".

**04d, monthly on the 31st**

- Next due Thu 31 Dec.
- Repeat reads "Every month on the 31st", with the month-end note.
- Next: "Maya · 31 Dec, 31 Jan, 28 Feb".

**04e, bins Wed→Thu with a live turn**

- Next due chips: "Thu 3 Dec · first available · 2 bin nights this week" and "**Thu 10 Dec** · replaces Wed 9 Dec".
- Banner: "Changes start with the one due Thu 10 Dec (Maya). Liam's turn tomorrow stays as it is, and stays on To do until Wed 9 Dec, 18:00."

**04f, rotation edit.** Unchanged, plus the order rule.

**04g, weekly → daily (opened from Coming up, switched to All upcoming)**

- Next due: **Thu 3 Dec · first available** (suggested); Wed 2 Dec is disabled with its reason.
- The amber reminder issue keeps its fix button.

### 6.4 One turn (05a, 05b, 05c, 05d, opened from To do → Just Wed 2 Dec)

**05a, moved to Thu 3 Dec at 07:00, Who Maya**

- The Repeat line reads "Every Wednesday · change in All upcoming".
- Complete is disabled (the reason shows on tap or focus on mobile).
- Skip is disabled, with "Save or cancel your changes first".

**05b, Skip.** The section is headed "Skip", with the button "Skip Wed 2 Dec". Confirmation:

> **Skip Wednesday's bins?** It leaves To do and no one needs to do it. Liam's turn is skipped; Maya is still next on Wed 9 Dec. **You can't undo a skip.**
>
> [Keep it] [Skip it]

For a fixed person: "Sarah won't need to do it." For Open: "It leaves To do."

**05c, locked**

- Banner: "Liam has already marked this one done, so its time can't change (even if that's undone). To change future weeks, use All upcoming."
- Fields read as text.

**05d.** The discard dialog.

### 6.5 Errors (06)

**Order:**

- "Shows on To do (Wed 07:30) is after it's due (Wed 07:00). Pick an earlier show time."
- "Closes needs to be after the planned time…"

**Bound:** "A weekly task can show at most a week before it's due."

**Floor** (on the field that caused it): "Liam's turn is due tomorrow at 07:00. Showing Thursday's from 06:00 would close his early." [Show from 07:00] [Make Fri 4 Dec the first]

**PAST_CUTOFF** (only when Shows is pinned): "Wed 2 Dec's bins close on Tue 8 Dec at 18:00, before the new due time. Pick an earlier time, or set **Closes** below."

**Changed elsewhere:** "This task changed while you were editing. Your edits are kept." [Update and review]. This re-applies the draft rule to the new next position, re-runs the floor, and previews.

**LOCKED:** a banner with Reload.

**Members:**

- "Take turns needs at least two people."
- "Removed former members from the list."

**Other errors:**

- Recipient: "Choose who gets this reminder."
- Open repeat: "Choose who to remind when no one's assigned."
- NEEDS_TIME: "Add a due time."
- PAST: "That would start in the past. Pick a later day."
- Network: "Couldn't save. Check your connection and try again." [Try again]

**DST notes** (amber).

### 6.6 Doer (07a, 07b)

**07a, Liam's turn**

- Summary, then **Your reminder for this one** ("Same as every week · tonight 20:00").
- Help: "Only approvers can change the reminder for every week."
- "Your task reminders are off, so this won't reach you." [Turn on task reminders]
- Footer: Close, which becomes **Save reminder** after a change.

**07b, the Open Washing task.** A row-data summary, with Close.

### 6.7 Flexible (08b, 08c)

**08b, Vacuum**

- Summary: "2 times a week, any days · 1 done · until it resets on Monday · Reminds you on Friday at 18:00 if not done twice".
- CYCLE reminder.

**08c, "Use set days instead" → Every Thursday**

- Banner: "This week's target still counts until it resets on Monday. Set days start after that."
- Due (first date) chips: "Thu 3 Dec · this week's target counts until Monday" (disabled) | **Thu 10 Dec · first available** (selected). Repeat reads "Every Thursday".
- Shows: suggested "The day before from 18:00", because it's a new repeat with Due 07:00.
- Summary Next for Who = Sarah: "Sarah · Thu 10, 17, 24 Dec".

### 6.8 Reminder presets board (08a)

### 6.9 Late logging (09a, 09b, 09c)

- On desktop it is a dialog; on mobile it is a **bottom sheet** with a drag handle.
- DayPicker (backwards) plus TimeSelect: the turn's due time first, future times hidden, stored times in order.
- **Labels:**
  - Rotation: "Yesterday's turn (Liam)", "Friday's turn (Liam)", "Thursday's turn (Maya, moved to Friday)"
  - Fixed person or Open: "Friday's one (Sarah)", "Friday's one (Open)"
  - Flexible: "This week's target (1 of 2 done)"
  - "**Log as extra work**" (doesn't count towards any task)
- **09b:** the instruction sits above the radios, nothing is preselected, and Log it is disabled. Friday's turn was due Fri 27 Nov by 18:00; Thursday's (moved) by 12:00.
- **09c fold:** both options unselected, and Log it disabled. **Gap:** rejected with the explanation.

### 6.10 Notification settings (10)

- **Save model:** every control saves on change. A small status appears **next to the control that changed** ("Saved ✓", "Saving…", "Couldn't save · Retry") and is announced politely. Recap sends only the edited field and rebases on the response.

| Control | Default | Copy and component | Payload |
|---|---|---|---|
| Task reminders (switch) | off | "Reminders set on tasks, like the bins at 20:00." Device line: "This phone: ✓ ready for notifications" / "This phone isn't set up for notifications [Turn on]" / "Blocked in this browser's settings" | `taskReminders` |
| Household activity (switch) | on | "When someone finishes a task or needs approval." | `householdActivity` |
| Recap (Off / Daily / Weekly segments). Day, time, Include Open tasks and time zone sit in an **indented group shown only when Recap isn't Off**. | Off | "A short list of your unfinished tasks with no due date, schedule or reminder. Skipped when there's nothing to do." | `frequency` |
| Recap day | Sun | WeekdayPicker (7-column grid) | `day` |
| Recap time | 20:00 | TimeSelect, compact | `time` |
| Include Open tasks | off | "Open tasks have no one assigned. Include them so you can pick them up." | `followOpen` |
| Time zone (inside the recap group) | household | "Recap times are in Auckland time. **Use another time zone**" | `timeZone` |
| Quiet hours (switch) | off | "From [22:00 ▾] until [07:00 ▾]" (compact TimeSelects). "Reminders and recaps due then are skipped, not delayed. Uses Auckland time." | `quietFrom` / `quietUntil` |

---

## 7. Accessibility

1. **Sheet**
   - Radix Dialog: `role="dialog"`, `aria-modal`, `aria-labelledby` pointing at the `h2`.
   - Focus is trapped, with initial focus on the heading.
   - On close, focus returns to the opening row's name button, or the next row's if that row is gone.
   - The discard AlertDialog starts on **Keep editing**.
   - Header and footer are pinned (sticky); the body scrolls.
2. **Rows**
   - The name is a `<button>` with an `::after` hit area.
   - Did it earlier and Complete are separate, named tab stops.
   - Groups are `h2` + `ul`.
3. **Focus after state changes**

   | Event | Focus moves to |
   |---|---|
   | Tick-off | that row's **Undo** |
   | Row collapse (if focus was in it) | the next row's name, or the group heading if it was the last row |
   | Undo | the restored row's Complete button |
   | Sheet Complete | the row's Undo, after the sheet closes |
   | Skip confirmed | the scope switch |
   | Skip cancelled | the Skip button |
   | DefaultableField Change / Hide options | the first option / the Change button |
   | Error on Save | the first invalid field (opening its section) |
4. **Visible focus**
   - `:focus-visible { outline: 2px solid #fafafa; outline-offset: 2px }` on buttons, links, link-buttons, disclosures, icon buttons, switches and the row name button.
   - Chips use `label:has(input:focus-visible)`.
   - #fafafa on #0b0b0d is 19:1. On the white selected chip, the 2 px offset gap keeps the ring against the dark background.
   - Rendered in 01b (Undo) and 03b (the Today chip).
5. **Radio chips and segments**
   - Native `input type="radio"` in a `fieldset`/`legend`; arrow keys move and Tab leaves.
   - Where three-letter weekdays are shown (flexible reminder, recap day), full names are sr-only text inside the label. There is no `aria-label` on labels.
   - **Scroll anchoring:** the last-tapped control keeps its position on screen when content above it changes (§2.2).
6. **Names and states**
   - Every icon button is named.
   - Switches use `role="switch"` + `aria-checked`, and checkboxes are native.
   - Disclosures use `aria-expanded` + `aria-controls`.
   - Disabled actions with a reason use `aria-disabled="true"` + `aria-describedby` pointing at the visible reason.
7. **Errors and unavailable options**
   - Invalid fields get `aria-invalid` + `aria-describedby`.
   - On Save, an assertive live region announces "1 problem: Shows on To do is after it's due."
   - Unavailable *options* in radio groups use the native **`disabled`** attribute, so arrow keys skip them. The reason is visible inside the chip and is also listed in the fieldset's description (`aria-describedby` pointing at a short "Unavailable: Wed 2 Dec, Liam's turn is still due tomorrow at 07:00" line). Disabled *actions* (Complete, Skip, Save) stay `aria-disabled` and focusable, with the reason described. Past *time suggestions* are removed instead.
8. **Live regions**
   - The summary card isn't live. A hidden polite region announces only the changed sentence, 600 ms after the preview resolves.
   - The To do region announces tick-off and undo.
   - Settings announces "Saved" per control.
   - **Did it earlier:** on success, "Feed the cat logged for yesterday's turn (Liam). 3 points." The dialog closes and focus returns to the row. On a turn conflict (assertive): "Liam's Friday turn was just completed. The list has been refreshed. Choose again." Focus moves to the "Counts towards" legend.
   - **Doer reminder:** "Reminder saved for Wed 2 Dec." Turning reminders on announces "Task reminders on. This phone is ready."
   - **Floor recheck at Save:** "That first date has passed. Pick again." (assertive).
   - **Making a task repeat:** "Repeats every Wednesday, starting tomorrow." (polite).
9. **Targets and contrast**
   - **Button size `touch`** = `min-h-11 min-w-11`, used for every mobile control. Chips are 44 px on mobile and 36 px on desktop.
   - Muted text 7.9:1, placeholder #8f8f99 6.0:1, red #f87171 6.4:1, amber #fbbf24 11:1.
   - No state relies on colour alone.
   - `prefers-reduced-motion` removes the highlight and collapse animations.
10. **Mockups.** The HTML uses this markup (`button`, `label`, `fieldset`/`legend`, `input type=radio`, `role=switch`, `role=dialog`/`alertdialog`, listbox/option, sr-only weekday text).

---

## 8. Server and API changes

| ID | Status | Endpoint | Field (direction, type) | Implementation notes |
|---|---|---|---|---|
| **S1** | Required | `saveTiming`, `previewTiming` | in `defaultAssigneeMemberId?: string \| null` | See the S1 notes below. |
| **S1a** | Approved | `timingDetails` | out `series.rotationNextIndex: number \| null` = `(series.position − anchorPosition) mod n` | Read-only. |
| **S2** | Approved | `timingDetails`, `previewTiming` | out `reminder.recipient.taskRemindersEnabled: boolean`, `reminder.recipient.hasPushDevice: boolean`; for rotations, `rotationReach: { memberId, taskRemindersEnabled, hasPushDevice }[]` | `hasPushDevice` = the member has ≥ 1 push subscription. Read-only. |
| **S3** | Approved | `timingDetails` | out `series.template: { opensLocal, atLocal, dueLocal, expiresLocal, anchorPosition }` | Read-only copy of the current version. |
| **S6** | Approved, with guardrails | `saveTiming` (series create) | in `startNow?: boolean` | See the S6 guardrails below. |
| **S7** | **Required** | `timingDetails`, `previewTiming` | out `series.predecessor: { position, dueAt, intendedAt, expiresAt, hasExplicitExpiry, hasLogs, occurrenceOverridden, assigneeMemberId, assigneeName } \| null` | The live row at `series.position − 1` (`liveOccurrenceWhere`), independent of which row opened the sheet. It feeds the floor, the banner and the two-in-a-row check. `previewTiming` returns it too, so "Update and review" re-checks. |
| **Guard** | Included | `reviseScheduleTiming` | predecessor `expiresAt = max(nextOpening, dueAt)` (`dueAt ?? intendedAt`; if `intendedAt` = cutoff, add 1 minute) | Defence in depth. The client floor still applies. **Update AGENTS.md at implementation time:** the line "an open predecessor with a default cutoff and no recorded work closes at the revised next opening" becomes "…closes at `max(revised next opening, its dueAt ?? intendedAt)`". |
| S4 | Rejected | – | – | Wall-clock minutes instead. |
| S5 | Removed | – | – | – |
| Month arithmetic | Unchanged | – | – | The UI restriction applies (§4.2.4). |

**S1 notes**

- **Series scope:**
  - Set `schedule.source.assignedToId` in the same transaction. This is valid only when the result has no rotation.
  - A **Who-only change must not return early** at `if (!series?.template) return result` (`taskSchedules.ts:964`). Treat it like a rotation change, with no new version row: snapshot logs, update the source, and call `refreshScheduleAssignees(tx, schedule, now, members, next.position)`.
  - **Preview:** pass the new default with `usesNewDefault = (rotationChanged || defaultChanged) && position >= firstPosition` (`:444-450`), so the summary shows the new person.
- **Unscheduled occurrence:** add `defaultAssigneeMemberId !== undefined` to `changesDetailsOnly` (`:709-710`), so a one-off with logs can still be reassigned without LOCKED. Write `task.assignedToId` with the Manage assignee rules.
- **Flexible scope:** `planTimingEdit` returns before writing (`:941-944`). Write the assignee there before the reminder.
- **All scopes:**
  - Validate with `assertTaskAssignmentMembers`; approver only.
  - Return the new assignee in the preview result.

**S6 guardrails**

- **Allowed only** when converting an unscheduled one-off: `!isRecurring`, status ACTIVE, and no qualifying (pending or approved, non-reverted) logs. The source's own timing doesn't matter.
- **Never** for a flexible task.
- **Position 0:** the server sets `firstPosition = 0` only when **position 0's encoded timing** has opening ≤ now and due (or planned time, when there's no due) > now. Otherwise it rejects with `TASK_TIMING_UNAVAILABLE`. This is about the new repeat's first turn, **not** the source one-off's `dueAt`. A one-off with no due date ("Put the glass out") qualifies.
- **Rotation** anchor stays 0.
- **Rows:** the one-off's own row ends via `cadenceEndsAt = now` as today. Position 0 is a **new row** that replaces it. The UI copy says so.
- **Reminders:** an EXPLICIT reminder on the one-off is not copied. The UI offers the equivalent DEADLINE reminder.
- **Client switch at Save:** when the Save recheck finds the chosen first date's opening has just passed and its due hasn't, the client sends `startNow: true` (§4.2.3). The server applies the same position-0 test, so a race either succeeds as S6 or returns `TASK_TIMING_UNAVAILABLE`, which the sheet handles with "Update and review".
- **Defaults that avoid errors:** an auto-picked first date is sent with `by = L(date, 23:59)`, so it never produces `TASK_TIMING_NEEDS_TIME`.

---

## 9. Tap counts

These count from To do after typing the name and pressing Add. Opening the sheet and Save are included.

**Weekly bins night** (04b, "Put the glass out"; page 12 shows the block order before and after)

| # | Tap | Result |
|---|---|---|
| 1 | The new row | The sheet opens (a one-off) |
| 2 | Due **Tomorrow** | Wed 2 Dec |
| 3 | **07:00** | "Due tomorrow at 07:00" |
| 4 | Repeat **Every week** (now reads "Every Wednesday") | A repeat whose first one is tomorrow. Shows becomes the suggested "The day before from 18:00", so it's on To do tonight (S6). Announced. |
| 5 | Who **Take turns** | Sarah → Liam → Maya. Liam's reach warning appears. |
| 6 | **The evening before at 20:00** (suggestion) | DEADLINE 660 |
| 7 | **Save** | |

**Total: 7 taps** (round 3 final: 6). The DayPicker covers all 7 weekdays, so the count is the same whatever weekday the task is set up on.

**Why the extra tap is worth it.** Round 3's single "Wed" tap also chose the start for you ("This week"), which needed a separate Starting concept and a weekday row. It also changed blocks above the finger. Now:

- you pick the first date the way you would for any task;
- Repeat is one 4-chip row;
- the Starting and day-rule rows are gone;
- nothing above the tapped chip moves.

That's 5 fewer concepts for 1 more tap. It also makes the start explicit ("due tomorrow, every week") instead of an inferred "This week". For a task that already has a date, making it repeat takes **one** tap.

**Deadline tonight** (03b, Clean the oven): open · **Today** · **20:00** · **30 minutes before** (suggestion) · **Save** = **5 taps**, the same as round 3. After 20:00, the same taps work with 21:00 or 22:00.

## 10. Edge cases

| Case | Handling |
|---|---|
| DST gap or fold | `resolveTaskLocal`; an amber note. Late logging asks about a fold and rejects a gap. |
| DEADLINE on a DST night | Wall-clock minutes; the true time shows in the Next line. |
| Month end | Same-day restriction, S3 anchor and preview, the clamped-edit guard. |
| Interval bound | Disabled options with a reason; re-validated when the interval changes. |
| Stored values matching no preset | Custom shows the exact value; re-sent byte-identical if untouched. |
| Empty Show on calendar work | DefaultableField default; `withDefaultOpening(..., keptOpening)`. |
| Locked after completion | Read-only text plus the reason. The reminder and Save stay only while editable. |
| Live turn on any repeat edit | S7 floor on every edit, strict when Planned = Due, plus the server guard. |
| Opened from Coming up | S7 gives the same predecessor. |
| Flexible conversion | Floor includes `cadenceEndsAt`; position 0; rotation anchored at 0. |
| One-off conversion this week | S6 guardrails; a new row replaces the one-off; EXPLICIT reminder not copied. |
| Rotation edits | Next-first list, draft-driven badge, preview, two-in-a-row warning, former members removed. |
| Recipient can't receive | S2 preference and device flags; one-tap fix for yourself. |
| Open repeat without a recipient | "Choose who to remind when no one's assigned." |
| Dated task and recaps | Hint plus a valid suggestion. |
| Series changed elsewhere | Update and review re-applies the rule and re-runs the floor. |
| Doer opening a task they can't access | Row-data summary, with no request. |
