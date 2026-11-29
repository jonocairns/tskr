import { Temporal } from "@js-temporal/polyfill";
import {
	createLatestRunner,
	foldDefaultOpening,
	getKeptOpeningOutcome,
	hasMoreTiming,
	type KeptOpening,
	withDefaultOpening,
} from "@/lib/taskTimingForm";

const flush = async () => {
	for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

describe("hasMoreTiming", () => {
	it("stays closed for a task with only a deadline", () => {
		expect(hasMoreTiming({ at: null, show: null, expires: null })).toBe(false);
		expect(hasMoreTiming({ at: "", show: "", expires: "" })).toBe(false);
	});

	it("opens when a folded field has a value", () => {
		expect(hasMoreTiming({ at: "2026-01-06T18:00", show: null, expires: null })).toBe(true);
		expect(hasMoreTiming({ at: null, show: "2026-01-06T18:00", expires: null })).toBe(true);
		expect(hasMoreTiming({ at: null, show: null, expires: "2026-01-06T18:00" })).toBe(true);
	});
});

describe("default opening", () => {
	const byOnly = { show: "2026-01-07T00:00", at: null, by: "2026-01-07T07:00", expires: null };

	it("keeps a By-only calendar task folded and resubmits its stored opening", () => {
		const shown = foldDefaultOpening(byOnly, true);
		expect(shown.show).toBeNull();
		expect(hasMoreTiming(shown)).toBe(false);
		expect(withDefaultOpening(shown, true)).toEqual(byOnly);
	});

	it("uses the At date ahead of the By date, as the server does", () => {
		const stored = { show: "2026-01-06T00:00", at: "2026-01-06T18:00", by: "2026-01-07T07:00", expires: null };
		expect(foldDefaultOpening(stored, true).show).toBeNull();
		expect(foldDefaultOpening({ ...stored, show: "2026-01-07T00:00" }, true).show).toBe("2026-01-07T00:00");
	});

	it("keeps a chosen visibility time, including one a clock change moved off midnight", () => {
		expect(foldDefaultOpening({ ...byOnly, show: "2026-01-06T18:00" }, true).show).toBe("2026-01-06T18:00");
		expect(foldDefaultOpening({ ...byOnly, show: "2026-01-07T01:00" }, true).show).toBe("2026-01-07T01:00");
		expect(withDefaultOpening({ ...byOnly, show: "2026-01-06T18:00" }, true).show).toBe("2026-01-06T18:00");
	});

	it("lets a series follow an edited By date when the visibility field is left empty", () => {
		expect(withDefaultOpening({ ...byOnly, show: null, by: "2026-01-08T07:00" }, true).show).toBe("2026-01-08T00:00");
		expect(withDefaultOpening({ show: null, at: null, by: null, expires: null }, true).show).toBeNull();
	});

	describe("for one occurrence", () => {
		const timeZone = "Pacific/Auckland";
		const instant = (local: string) => new Date(Temporal.ZonedDateTime.from(`${local}[${timeZone}]`).epochMilliseconds);
		// A daily occurrence due at 18:00 that closes when the next one opens.
		const daily = { show: null, at: null, by: "2026-12-01T18:00", expires: null };
		const dailyKept: KeptOpening = { local: "2026-12-01T00:00", timeZone, cutoff: instant("2026-12-02T00:00") };
		const resolve = (timing: typeof daily | Record<keyof typeof daily, string | null>, kept = dailyKept) =>
			withDefaultOpening(timing, true, kept).show;

		it("keeps the opening when untouched or when the deadline moves later the same day", () => {
			expect(resolve(daily)).toBe(dailyKept.local);
			expect(resolve({ ...daily, by: "2026-12-01T22:00" })).toBe(dailyKept.local);
			expect(resolve({ ...daily, at: "2026-12-01T00:00" })).toBe(dailyKept.local);
			// Removing the deadline leaves the opening it already had.
			expect(resolve({ ...daily, by: null })).toBe(dailyKept.local);
		});

		it("moves a daily occurrence to tomorrow along with its opening", () => {
			expect(resolve({ ...daily, by: "2026-12-02T18:00" })).toBe("2026-12-02T00:00");
		});

		it("matches the server at the cutoff: By may meet it, At must come before it", () => {
			expect(resolve({ ...daily, by: "2026-12-02T00:00" })).toBe(dailyKept.local);
			expect(resolve({ ...daily, by: "2026-12-02T00:01" })).toBe("2026-12-02T00:00");
			expect(resolve({ ...daily, by: null, at: "2026-12-01T23:59" })).toBe(dailyKept.local);
			expect(resolve({ ...daily, by: null, at: "2026-12-02T00:00" })).toBe("2026-12-02T00:00");
		});

		it("moves a weekly occurrence's opening only once the deadline passes the next opening", () => {
			const weekly = { local: "2026-12-01T00:00", timeZone, cutoff: instant("2026-12-08T00:00") };
			expect(resolve({ ...daily, by: "2026-12-03T09:00" }, weekly)).toBe(weekly.local);
			expect(resolve({ ...daily, by: "2026-12-08T09:00" }, weekly)).toBe("2026-12-08T00:00");
			expect(resolve({ ...daily, by: "2026-12-10T09:00" }, weekly)).toBe("2026-12-10T00:00");
		});

		it("moves the opening when it would come after the new time", () => {
			expect(resolve({ ...daily, by: "2026-11-30T09:00" })).toBe("2026-11-30T00:00");
			expect(resolve({ ...daily, at: "2026-11-29T18:00", by: "2026-12-01T09:00" })).toBe("2026-11-29T00:00");
		});

		it("keeps the opening under a cutoff the member entered", () => {
			expect(resolve({ ...daily, by: "2026-12-02T18:00", expires: "2026-12-03T00:00" })).toBe(dailyKept.local);
		});

		it("allows a day when clearing a chosen cutoff leaves the new one to the server", () => {
			const unknown = { ...dailyKept, cutoff: null };
			expect(resolve({ ...daily, by: "2026-12-02T00:00" }, unknown)).toBe(dailyKept.local);
			expect(resolve({ ...daily, by: "2026-12-02T09:00" }, unknown)).toBe("2026-12-02T00:00");
		});

		it("says why the stored opening gives way", () => {
			expect(getKeptOpeningOutcome({ ...daily, by: "2026-12-01T22:00" }, dailyKept)).toBe("kept");
			expect(getKeptOpeningOutcome({ ...daily, by: "2026-11-30T09:00" }, dailyKept)).toBe("beforeOpening");
			expect(getKeptOpeningOutcome({ ...daily, by: "2026-12-02T09:00" }, dailyKept)).toBe("afterCutoff");
		});

		it("leaves a chosen visibility time alone", () => {
			expect(resolve({ ...daily, show: "2026-11-30T18:00", by: "2026-12-02T18:00" })).toBe("2026-11-30T18:00");
		});
	});

	it("leaves a one-off's midnight visibility as entered", () => {
		expect(foldDefaultOpening(byOnly, false)).toBe(byOnly);
		expect(withDefaultOpening({ ...byOnly, show: null }, false).show).toBeNull();
	});
});

describe("createLatestRunner", () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it("runs once after edits pause", async () => {
		const run = jest.fn(async () => "summary");
		const onResult = jest.fn();
		const runner = createLatestRunner({ delayMs: 400, run, onResult });
		runner.schedule();
		jest.advanceTimersByTime(399);
		runner.schedule();
		jest.advanceTimersByTime(399);
		expect(run).not.toHaveBeenCalled();
		jest.advanceTimersByTime(1);
		await flush();
		expect(run).toHaveBeenCalledTimes(1);
		expect(onResult).toHaveBeenCalledWith("summary");
	});

	it("ignores a response that arrives after a newer request", async () => {
		const pending: Array<(value: string) => void> = [];
		const run = jest.fn(() => new Promise<string>((resolve) => pending.push(resolve)));
		const onResult = jest.fn();
		const runner = createLatestRunner({ delayMs: 400, run, onResult });
		runner.schedule();
		jest.advanceTimersByTime(400);
		runner.schedule();
		jest.advanceTimersByTime(400);
		expect(pending).toHaveLength(2);
		pending[1]("newer");
		await flush();
		pending[0]("older");
		await flush();
		expect(onResult).toHaveBeenCalledTimes(1);
		expect(onResult).toHaveBeenCalledWith("newer");
	});

	it("reports nothing to show when the request is rejected", async () => {
		const onResult = jest.fn();
		const runner = createLatestRunner<string>({
			delayMs: 400,
			run: () => Promise.reject(new Error("Add a time to start the calendar schedule.")),
			onResult,
		});
		runner.schedule();
		jest.advanceTimersByTime(400);
		await flush();
		expect(onResult).toHaveBeenCalledWith(null);
	});

	it("drops pending and in-flight work when cancelled", async () => {
		const pending: Array<(value: string) => void> = [];
		const run = jest.fn(() => new Promise<string>((resolve) => pending.push(resolve)));
		const onResult = jest.fn();
		const runner = createLatestRunner({ delayMs: 400, run, onResult });
		runner.schedule();
		jest.advanceTimersByTime(400);
		runner.cancel();
		pending[0]("late");
		runner.schedule();
		runner.cancel();
		jest.advanceTimersByTime(400);
		await flush();
		expect(run).toHaveBeenCalledTimes(1);
		expect(onResult).not.toHaveBeenCalled();
	});
});
