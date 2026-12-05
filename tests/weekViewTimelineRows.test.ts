/** @jest-environment jsdom */

jest.mock("@/components/task-actions/presetIcons", () => ({ PresetIconGlyph: () => null }));
jest.mock("@/lib/i18nClient", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) =>
			key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? "")),
	}),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { WeekViewTimeline } from "@/components/WeekViewTimeline";
import type { WeekViewTimelineEntry } from "@/lib/week-view/buildTimeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const alex = { id: "alex", name: "Alex", email: null };
const sam = { id: "sam", name: null, email: "sam@example.com" };

const makeEntry = (overrides: Partial<WeekViewTimelineEntry> = {}) =>
	({
		id: "log-1",
		type: "completed",
		occurredAt: "2026-01-05T09:30:00.000Z",
		description: "Vacuum",
		points: 3,
		status: "APPROVED",
		bucket: "QUICK",
		iconKey: null,
		assignedTaskId: "task-1",
		assignedTo: alex,
		completedBy: alex,
		...overrides,
	}) satisfies WeekViewTimelineEntry;

const renderRow = async (entry: WeekViewTimelineEntry, selectedUserId = "all") => {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () =>
		root.render(
			createElement(WeekViewTimeline, {
				entries: [entry],
				labels: { emptyTitle: "Nothing", emptyDescription: "Nothing yet" },
				selectedUserId,
				timeFormat: "H24",
				timeZone: "UTC",
			}),
		),
	);
	const row = container.querySelector("li")?.textContent;
	await act(async () => root.unmount());
	container.remove();
	return row;
};

// A row reads: name, facts in order (separators are CSS), then "+N" and its screen-reader text.
test("names the completer once when they did their own task", async () => {
	expect(await renderRow(makeEntry())).toBe("Vacuum09:30Alex+33 points");
});

test("adds the task's current assignee when someone else completed it", async () => {
	expect(await renderRow(makeEntry({ completedBy: sam }))).toBe("Vacuum09:30sam@example.comAssigned to Alex+33 points");
	// With a member selected, every row is theirs, so only the assignee is named.
	expect(await renderRow(makeEntry({ completedBy: sam }), "sam")).toBe("Vacuum09:30Assigned to Alex+33 points");
});

test("marks Open tasks and Quick logs, and puts awaiting approval first", async () => {
	expect(await renderRow(makeEntry({ assignedTo: null }))).toBe("Vacuum09:30AlexOpen+33 points");
	expect(await renderRow(makeEntry({ assignedTo: null, assignedTaskId: null }))).toBe(
		"Vacuum09:30AlexQuick log+33 points",
	);
	expect(await renderRow(makeEntry({ status: "PENDING" }), "alex")).toBe("VacuumAwaiting approval09:30+33 points");
});
