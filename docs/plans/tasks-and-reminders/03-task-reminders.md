# Individual task reminders

**Depends on brief 2.** Start with the [push sender](../../../src/lib/push.ts), [push router](../../../src/server/routers/push.ts), [service worker](../../../public/sw.js), and [notification settings](../../../src/components/PushNotifications.tsx).

## Implement

- Add **Remind me** to task details. Support one explicit date and time, a time relative to a deadline, or a day and time inside a flexible repeat cycle. Put the resolved time and recipient in the same preview as the task timing. A holiday move shifts a relative reminder with its occurrence. An explicit timestamp stays fixed unless changed.
- Target the current assignee or one chosen current member for an Open task. The recipient opts into task reminders in personal settings and can set quiet hours. Provide a separate household activity toggle and apply it to completion and Quick log pushes. Deliver in household time for task schedules and show which time zone quiet hours use.
- Persist reminder and delivery state in SQLite. Identify a logical send by occurrence or cadence window, recipient, and reminder. Group due reminders in the same household and delivery minute for a recipient. Route the push to the exact task or the grouped tasks on To do. Reuse its existing, authenticated completion control.
- Add a server-side runner to the standard Docker deployment that works with the browser closed. Atomically claim due work so concurrent workers choose one sender. Before sending, recheck membership, preferences, dates, expiry, and actionable task state, including pending approvals and a matching Quick log. Skip quiet-hours sends and sends that have aged past their useful window. Retry confirmed transient failures within the window. Treat an ambiguous provider outcome as final for automatic retries to prioritize avoiding duplicate nudges.
- Expose the same preference and delivery path for the recap work. Keep localized text and link generation inside the app’s normal account and household routing.

## Acceptance checks

- The bins reminder reaches one opted-in member before pickup. Finishing through either completion path before sending suppresses it even if approval is pending. Muting household activity still permits this reminder.
- Moving or skipping an occurrence updates its unsent reminder. Quiet hours, membership removal, expired tasks, and a restart after the useful window produce zero sends.
- Two due tasks in one delivery slot send one push linking to both. A restarted runner and two concurrent runners produce one logical delivery. Cover retryable and ambiguous failures using a fake sender and clock. Smoke-test the runner with the default Docker startup and persistent volume.
