import { getDefaultOccurrenceCutoff, getTaskSchedulePosition, getTaskScheduleTiming } from "@/lib/taskSchedule";
import { resolveTaskLocal } from "@/lib/taskTiming";

test("uses the first valid time after a DST gap, including a half-hour transition", () => {
	expect(resolveTaskLocal("2026-09-27T02:32", "Pacific/Auckland")).toEqual(new Date("2026-09-26T14:00:00Z"));
	expect(resolveTaskLocal("2026-10-04T02:15", "Australia/Lord_Howe")).toEqual(new Date("2026-10-03T15:30:00Z"));
});

test("a DST fold keeps one position and resolves to the earlier instant", () => {
	const version = {
		firstPosition: 0,
		anchorPosition: 0,
		interval: 1440,
		opensLocal: "2026-04-04T02:30",
		atLocal: null,
		dueLocal: null,
		expiresLocal: null,
		timeZone: "Pacific/Auckland",
	};
	expect(getTaskScheduleTiming(version, 1).availableAt).toEqual(new Date("2026-04-04T13:30:00Z"));
	for (const at of ["2026-04-04T13:30:00Z", "2026-04-04T14:30:00Z"]) {
		expect(getTaskSchedulePosition(version, new Date(at))).toBe(1);
	}
});

test("monthly timing clamps the opening and preserves its overnight offset", () => {
	const version = {
		firstPosition: 0,
		anchorPosition: 0,
		interval: 43200,
		opensLocal: "2026-01-31T18:00",
		atLocal: null,
		dueLocal: "2026-02-01T07:00",
		expiresLocal: null,
		timeZone: "Pacific/Auckland",
	};
	expect(getTaskScheduleTiming(version, 1)).toMatchObject({
		availableAt: new Date("2026-02-28T05:00:00Z"),
		dueAt: new Date("2026-02-28T18:00:00Z"),
	});
	expect(getTaskScheduleTiming(version, 2).availableAt).toEqual(new Date("2026-03-31T05:00:00Z"));
});

test("a fold across midnight does not rewind the latest canonical position", () => {
	const version = {
		firstPosition: 0,
		anchorPosition: 0,
		interval: 1440,
		opensLocal: "2009-10-31T00:00",
		atLocal: null,
		dueLocal: null,
		expiresLocal: null,
		timeZone: "America/Goose_Bay",
	};
	expect(getTaskSchedulePosition(version, new Date("2009-11-01T02:59:59Z"))).toBe(0);
	expect(getTaskScheduleTiming(version, 1).availableAt).toEqual(new Date("2009-11-01T03:00:00Z"));
	for (const at of ["2009-11-01T03:00:00Z", "2009-11-01T03:01:00Z", "2009-11-01T04:00:00Z"]) {
		expect(getTaskSchedulePosition(version, new Date(at))).toBe(1);
	}
});

test("a default cutoff never closes before the deadline and stays after a planned time", () => {
	const opening = new Date("2026-11-25T00:00:00Z");
	const later = new Date("2026-11-25T07:00:00Z");
	expect(getDefaultOccurrenceCutoff(opening, { dueAt: null, intendedAt: null })).toEqual(opening);
	expect(getDefaultOccurrenceCutoff(opening, { dueAt: new Date("2026-11-24T07:00:00Z"), intendedAt: null })).toEqual(
		opening,
	);
	expect(getDefaultOccurrenceCutoff(opening, { dueAt: later, intendedAt: null })).toEqual(later);
	expect(getDefaultOccurrenceCutoff(opening, { dueAt: null, intendedAt: later })).toEqual(
		new Date("2026-11-25T07:01:00Z"),
	);
	expect(getDefaultOccurrenceCutoff(opening, { dueAt: later, intendedAt: later })).toEqual(
		new Date("2026-11-25T07:01:00Z"),
	);
});
