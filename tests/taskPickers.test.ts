import {
	ANY_TIME,
	formatClockTime,
	formatPlainDate,
	getDayOptions,
	getLocalNow,
	getTimeOptions,
	getTurnDayWindowStart,
	TIME_SUGGESTIONS,
} from "@/lib/taskPickers";

describe("getTimeOptions", () => {
	it("hides due times that have passed today, keeping Any time while 23:59 is ahead", () => {
		expect(getTimeOptions({ suggestions: TIME_SUGGESTIONS.due, value: null, isToday: true, nowTime: "19:10" })).toEqual(
			{ options: [ANY_TIME, "20:00", "21:00", "22:00"], hidPast: true },
		);
	});

	it("offers every suggestion on another day", () => {
		expect(
			getTimeOptions({ suggestions: TIME_SUGGESTIONS.due, value: null, isToday: false, nowTime: "19:10" }),
		).toEqual({ options: [...TIME_SUGGESTIONS.due], hidPast: false });
	});

	it("inserts a stored time in time order and keeps it even when it has passed", () => {
		expect(
			getTimeOptions({ suggestions: TIME_SUGGESTIONS.due, value: "08:15", isToday: false, nowTime: "19:10" }).options,
		).toEqual([ANY_TIME, "07:00", "08:15", "09:00", "12:00", "18:00", "20:00", "21:00", "22:00"]);
		expect(
			getTimeOptions({ suggestions: TIME_SUGGESTIONS.due, value: "07:00", isToday: true, nowTime: "19:10" }).options,
		).toEqual([ANY_TIME, "07:00", "20:00", "21:00", "22:00"]);
	});

	it("appends a stored time later than every suggestion", () => {
		expect(
			getTimeOptions({ suggestions: TIME_SUGGESTIONS.shows, value: "22:30", isToday: false, nowTime: "00:00" }).options,
		).toEqual([...TIME_SUGGESTIONS.shows, "22:30"]);
	});

	it("hides times still to come when logging late", () => {
		expect(
			getTimeOptions({
				suggestions: TIME_SUGGESTIONS.lateLogging,
				value: null,
				isToday: true,
				nowTime: "12:00",
				direction: "past",
			}).options,
		).toEqual(["07:00", "09:00", "12:00"]);
	});
});

describe("getDayOptions", () => {
	it("covers seven days from today so every weekday is one tap away", () => {
		const options = getDayOptions({ today: "2026-12-01", value: null });
		expect(options.map(({ date }) => date)).toEqual([
			"2026-12-01",
			"2026-12-02",
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
		]);
		expect(options.slice(0, 3).map(({ relative }) => relative)).toEqual(["today", "tomorrow", null]);
	});

	it("adds a stored date outside the list as an extra chip in date order", () => {
		expect(getDayOptions({ today: "2026-12-01", value: "2026-12-31" }).at(-1)?.date).toBe("2026-12-31");
		expect(getDayOptions({ today: "2026-12-01", value: "2026-11-30" })[0]).toEqual({
			date: "2026-11-30",
			relative: "yesterday",
		});
	});

	it("runs backwards for late logging", () => {
		const options = getDayOptions({ today: "2026-12-01", value: null, direction: "past" });
		expect(options.slice(0, 3)).toEqual([
			{ date: "2026-12-01", relative: "today" },
			{ date: "2026-11-30", relative: "yesterday" },
			{ date: "2026-11-29", relative: null },
		]);
		expect(getDayOptions({ today: "2026-12-01", value: "2026-11-01", direction: "past" }).at(-1)?.date).toBe(
			"2026-11-01",
		);
	});
});

describe("getTurnDayWindowStart", () => {
	it("centres a later turn's days on its planned day without offering past days", () => {
		expect(getTurnDayWindowStart("2026-12-01", "2026-12-09")).toBe("2026-12-06");
		expect(getTurnDayWindowStart("2026-12-01", "2026-12-02")).toBe("2026-12-01");
		expect(getTurnDayWindowStart("2026-12-01", null)).toBe("2026-12-01");
	});
});

describe("formatting helpers", () => {
	it("reads the household's local date and minute", () => {
		expect(getLocalNow(new Date("2026-12-01T06:10:00Z"), "Pacific/Auckland")).toEqual({
			today: "2026-12-01",
			time: "19:10",
		});
	});

	it("formats plain dates and clock times without the viewer's zone", () => {
		expect(formatPlainDate("2026-12-02", { weekday: "short" })).toBe("Wed");
		expect(formatClockTime("20:00", false)).toBe("20:00");
		expect(formatClockTime("20:00", true)).toBe("8:00 PM");
		expect(formatClockTime("00:30", true)).toBe("12:30 AM");
	});
});
