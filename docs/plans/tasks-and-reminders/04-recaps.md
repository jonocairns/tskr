# Daily and weekly recaps

**Depends on brief 3.** Use its preference store, scheduling runner, delivery records, and links back to To do. Use the board’s current task data and eligibility rules.

## Implement

- Add a personal **Off / Daily / Weekly** choice with time, plus day for Weekly. Start Off. Let a person opt into following Open items in the household recap.
- Daily offers an end-of-day chance to tick off unfinished untimed tasks. Weekly can include a short recap of completed work when there are still items to follow up. Keep that follow-up set to tasks relevant to the recipient and include partial progress such as **1 of 2 this week**.
- Exclude tasks covered by their own reminder. Read the live board when generating the recap so fulfilled or awaiting-approval work drops out of the action list. For a flexible task due again next period, use progress from the active period. Skip a recap with no actionable items.
- Use one delivery per recipient, household, and scheduled recap period. Honor quiet hours and the preferred recap time zone. Expire a recap that misses its intended delivery window so downtime cannot result in a pile of catch-up pushes.

## Acceptance checks

- Enabling Daily or Weekly changes the next scheduled recap. Setting Off cancels an unsent one. One run includes only eligible personal and followed Open work, and omits tasks with individual reminders.
- An empty recap produces no push. A replay produces one logical delivery. Weekly shows the relevant progress and takes the user back to actionable tasks.
