import { Temporal } from "@js-temporal/polyfill";
import {
	decodeOccurrenceDraft,
	encodeOccurrenceDraft,
	getOccurrenceTimingForSave,
	getReminderSuggestion,
	getRepeatRule,
	getTimingProblems,
	type OccurrenceDraft,
	sameOccurrenceDraft,
} from "@/lib/taskDetailsForm";
import type { KeptOpening } from "@/lib/taskTimingForm";

const timeZone = "Pacific/Auckland";
const instant = (local: string) => new Date(Temporal.ZonedDateTime.from(`${local}[${timeZone}]`).epochMilliseconds);
const empty = { show: null, at: null, by: null, expires: null };

describe("one-off draft", () => {
	it("decodes an empty task to No date with the default Shows", () => {
		expect(decodeOccurrenceDraft(empty, false)).toEqual({
			dueDate: null,
			dueTime: null,
			show: { kind: "default" },
			at: { kind: "none" },
			expires: { kind: "none" },
		});
		expect(encodeOccurrenceDraft(decodeOccurrenceDraft(empty, false), false)).toEqual(empty);
	});

	it("reads Shows, Planned and Closes relative to the Due date", () => {
		const midnight = { show: "2026-12-01T00:00", at: "2026-12-01T18:00", by: "2026-12-01T20:00", expires: null };
		expect(decodeOccurrenceDraft(midnight, false)).toMatchObject({
			show: { kind: "midnight" },
			at: { kind: "dueDay", time: "18:00" },
		});
		const dayBefore = { show: "2026-11-30T18:00", at: null, by: "2026-12-01T20:00", expires: "2026-12-01T20:00" };
		expect(decodeOccurrenceDraft(dayBefore, false)).toMatchObject({
			show: { kind: "dayBefore", time: "18:00" },
			expires: { kind: "due" },
		});
		const custom = {
			show: "2026-11-20T09:00",
			at: "2026-11-30T09:00",
			by: "2026-12-01T20:00",
			expires: "2026-12-03T00:00",
		};
		expect(decodeOccurrenceDraft(custom, false)).toMatchObject({
			show: { kind: "date", local: "2026-11-20T09:00" },
			at: { kind: "date", local: "2026-11-30T09:00" },
			expires: { kind: "date", local: "2026-12-03T00:00" },
		});
		for (const timing of [midnight, dayBefore, custom]) {
			expect(encodeOccurrenceDraft(decodeOccurrenceDraft(timing, false), false)).toEqual(timing);
		}
	});

	it("stores Any time as 23:59 and keeps relative choices when the Due date moves", () => {
		const draft: OccurrenceDraft = {
			dueDate: "2026-12-02",
			dueTime: null,
			show: { kind: "dayBefore", time: "18:00" },
			at: { kind: "none" },
			expires: { kind: "due" },
		};
		expect(encodeOccurrenceDraft(draft, false)).toEqual({
			show: "2026-12-01T18:00",
			at: null,
			by: "2026-12-02T23:59",
			expires: "2026-12-02T23:59",
		});
		expect(encodeOccurrenceDraft({ ...draft, dueDate: "2026-12-05", dueTime: "07:00" }, false)).toMatchObject({
			show: "2026-12-04T18:00",
			by: "2026-12-05T07:00",
		});
	});

	it("drops due-relative choices when the Due date is cleared", () => {
		const draft = decodeOccurrenceDraft(
			{ show: "2026-12-01T00:00", at: "2026-12-01T18:00", by: "2026-12-01T20:00", expires: "2026-12-01T20:00" },
			false,
		);
		expect(encodeOccurrenceDraft({ ...draft, dueDate: null, dueTime: null }, false)).toEqual(empty);
	});
});

describe("one turn draft", () => {
	const stored = { show: "2026-12-01T18:00", at: null, by: "2026-12-02T07:00", expires: null };
	const kept: KeptOpening = { local: "2026-12-01T18:00", timeZone, cutoff: instant("2026-12-08T18:00") };

	it("keeps the stored opening as the default (As planned) when the Due time moves within it", () => {
		const draft = decodeOccurrenceDraft(stored, true);
		expect(draft.show).toEqual({ kind: "default" });
		expect(encodeOccurrenceDraft(draft, true, kept)).toEqual(stored);
		expect(encodeOccurrenceDraft({ ...draft, dueDate: "2026-12-03" }, true, kept)).toEqual({
			...stored,
			by: "2026-12-03T07:00",
		});
	});

	it("falls back to the default opening once the new Due date is before the stored opening", () => {
		const draft = decodeOccurrenceDraft(stored, true);
		expect(encodeOccurrenceDraft({ ...draft, dueDate: "2026-11-30" }, true, kept).show).toBe("2026-11-30T00:00");
	});

	it("re-sends untouched timing byte-for-byte", () => {
		const legacy = { show: "2026-12-01T18:00", at: null, by: "2026-12-02T07:00", expires: null };
		const draft = decodeOccurrenceDraft(legacy, true);
		const changedBack = { ...draft, dueTime: "07:00" };
		expect(sameOccurrenceDraft(draft, changedBack)).toBe(true);
		expect(
			getOccurrenceTimingForSave({
				draft: changedBack,
				initialDraft: draft,
				initialLocal: legacy,
				scheduled: true,
				kept,
			}),
		).toBe(legacy);
		expect(
			getOccurrenceTimingForSave({
				draft: { ...draft, dueTime: "09:00" },
				initialDraft: draft,
				initialLocal: legacy,
				scheduled: true,
				kept,
			}),
		).toEqual({ ...legacy, by: "2026-12-02T09:00" });
	});
});

describe("getTimingProblems", () => {
	it("names the field to change for each order rule", () => {
		expect(
			getTimingProblems({ show: "2026-12-02T07:30", at: null, by: "2026-12-02T07:00", expires: null }, timeZone),
		).toEqual([{ field: "show", problem: "showAfterDue" }]);
		expect(
			getTimingProblems({ show: null, at: "2026-12-02T09:00", by: "2026-12-02T07:00", expires: null }, timeZone),
		).toEqual([{ field: "at", problem: "plannedAfterDue" }]);
		expect(
			getTimingProblems(
				{ show: null, at: "2026-12-02T06:00", by: "2026-12-02T07:00", expires: "2026-12-02T06:00" },
				timeZone,
			),
		).toEqual([{ field: "expires", problem: "closesBeforeDue" }]);
		expect(
			getTimingProblems({ show: "2026-12-02T08:00", at: "2026-12-02T07:00", by: null, expires: null }, timeZone),
		).toEqual([{ field: "show", problem: "showAfterPlanned" }]);
	});

	it("needs Closes strictly after Shows and Planned, but allows it to equal Due", () => {
		expect(
			getTimingProblems({ show: null, at: null, by: "2026-12-02T07:00", expires: "2026-12-02T07:00" }, timeZone),
		).toEqual([]);
		expect(
			getTimingProblems(
				{ show: null, at: "2026-12-02T07:00", by: "2026-12-02T07:00", expires: "2026-12-02T07:00" },
				timeZone,
			),
		).toEqual([{ field: "expires", problem: "closesBeforePlanned" }]);
		expect(
			getTimingProblems({ show: "2026-12-02T07:00", at: null, by: null, expires: "2026-12-02T07:00" }, timeZone),
		).toEqual([{ field: "expires", problem: "closesBeforeShow" }]);
	});
});

describe("getRepeatRule", () => {
	it("reads the day from the Due date", () => {
		expect(getRepeatRule(10080, "2026-12-02")).toEqual({ kind: "weekly", weekday: 3 });
		expect(getRepeatRule(20160, "2026-12-03")).toEqual({ kind: "fortnightly", weekday: 4 });
		expect(getRepeatRule(43200, "2026-12-31")).toEqual({ kind: "monthly", day: 31 });
		expect(getRepeatRule(1440, "2026-12-31")).toEqual({ kind: "daily" });
		expect(getRepeatRule(525600, "2026-12-31")).toEqual({ kind: "yearly", date: "2026-12-31" });
		expect(getRepeatRule(60, "2026-12-31")).toBeNull();
	});
});

describe("getReminderSuggestion", () => {
	const now = instant("2026-12-01T19:10");

	it("suggests 30 minutes before when an hour before has already passed", () => {
		expect(
			getReminderSuggestion({
				timing: { show: null, at: null, by: "2026-12-01T20:00", expires: null },
				timeZone,
				now,
				allowEveningBefore: false,
			}),
		).toEqual({ kind: "halfHourBefore", at: instant("2026-12-01T19:30"), minutes: 30 });
	});

	it("suggests the morning for an Any time task", () => {
		expect(
			getReminderSuggestion({
				timing: { show: null, at: null, by: "2026-12-31T23:59", expires: null },
				timeZone,
				now,
				allowEveningBefore: false,
			}),
		).toMatchObject({ kind: "morning", minutes: 899 });
	});

	it("suggests the evening before for a turn that shows by then", () => {
		expect(
			getReminderSuggestion({
				timing: { show: "2026-12-01T18:00", at: null, by: "2026-12-02T07:00", expires: null },
				timeZone,
				now,
				allowEveningBefore: true,
			}),
		).toMatchObject({ kind: "eveningBefore", minutes: 660 });
		// A reminder before the task shows on To do is skipped.
		expect(
			getReminderSuggestion({
				timing: { show: "2026-12-01T21:00", at: null, by: "2026-12-02T07:00", expires: null },
				timeZone,
				now,
				allowEveningBefore: true,
			}),
		).toMatchObject({ kind: "hourBefore", minutes: 60 });
	});

	it("offers nothing without a due date or when every option has passed", () => {
		expect(getReminderSuggestion({ timing: empty, timeZone, now, allowEveningBefore: false })).toBeNull();
		expect(
			getReminderSuggestion({
				timing: { show: null, at: null, by: "2026-12-01T19:30", expires: null },
				timeZone,
				now,
				allowEveningBefore: false,
			}),
		).toBeNull();
	});
});
