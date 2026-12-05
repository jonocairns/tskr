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

const makeEntry = (overrides: Partial<WeekViewTimelineEntry> = {}): WeekViewTimelineEntry => ({
	id: "log-1",
	type: "completed",
	occurredAt: new Date().toISOString(),
	description: "Vacuum",
	points: 3,
	status: "APPROVED",
	bucket: "QUICK",
	iconKey: null,
	assignedTaskId: "task-1",
	assignedTo: alex,
	completedBy: alex,
	...overrides,
});

const renderFacts = async (entry: WeekViewTimelineEntry, selectedUserId = "all") => {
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
	// Each fact is a span in the row's facts line; the time is left out.
	const facts = Array.from(container.querySelectorAll("li span.-ml-3 > span")).map((fact) => fact.textContent);
	await act(async () => root.unmount());
	container.remove();
	return facts.filter((fact) => !/^\d{1,2}:\d{2}/.test(fact ?? ""));
};

test("names the completer once when they did their own task", async () => {
	expect(await renderFacts(makeEntry())).toEqual(["Alex"]);
});

test("adds the task's current assignee when someone else completed it", async () => {
	expect(await renderFacts(makeEntry({ completedBy: sam }))).toEqual(["sam@example.com", "Assigned to Alex"]);
	// With a member selected, every row is theirs, so only the assignee is named.
	expect(await renderFacts(makeEntry({ completedBy: sam }), "sam")).toEqual(["Assigned to Alex"]);
});

test("marks Open tasks and Quick logs, and awaiting approval first", async () => {
	expect(await renderFacts(makeEntry({ assignedTo: null }))).toEqual(["Alex", "Open"]);
	expect(await renderFacts(makeEntry({ assignedTo: null, assignedTaskId: null }))).toEqual(["Alex", "Quick log"]);
	expect(await renderFacts(makeEntry({ status: "PENDING" }), "alex")).toEqual(["Awaiting approval"]);
});
