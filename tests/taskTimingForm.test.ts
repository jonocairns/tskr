import {
	createLatestRunner,
	foldDefaultOpening,
	hasMoreTiming,
	isDraftRejection,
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

	it("keeps an occurrence's opening when its deadline moves later", () => {
		const kept = byOnly.show;
		expect(withDefaultOpening({ ...byOnly, show: null }, true, kept)).toEqual(byOnly);
		expect(withDefaultOpening({ ...byOnly, show: null, by: "2026-01-08T09:00" }, true, kept).show).toBe(kept);
		expect(withDefaultOpening({ ...byOnly, show: null, at: "2026-01-07T00:00" }, true, kept).show).toBe(kept);
	});

	it("moves an occurrence's opening only when it would come after the new time", () => {
		const kept = byOnly.show;
		expect(withDefaultOpening({ ...byOnly, show: null, by: "2026-01-06T09:00" }, true, kept).show).toBe(
			"2026-01-06T00:00",
		);
		expect(
			withDefaultOpening({ show: null, at: "2026-01-05T18:00", by: "2026-01-08T09:00", expires: null }, true, kept)
				.show,
		).toBe("2026-01-05T00:00");
		// Removing the deadline leaves the opening it already had.
		expect(withDefaultOpening({ show: null, at: null, by: null, expires: null }, true, kept).show).toBe(kept);
		expect(withDefaultOpening({ ...byOnly, show: "2026-01-06T18:00" }, true, kept).show).toBe("2026-01-06T18:00");
	});

	it("leaves a one-off's midnight visibility as entered", () => {
		expect(foldDefaultOpening(byOnly, false)).toBe(byOnly);
		expect(withDefaultOpening({ ...byOnly, show: null }, false).show).toBeNull();
	});
});

describe("isDraftRejection", () => {
	it("treats only a bad request as an unfinished draft", () => {
		expect(isDraftRejection(Object.assign(new Error("Add a time"), { data: { code: "BAD_REQUEST" } }))).toBe(true);
		expect(isDraftRejection(Object.assign(new Error("Task not found"), { data: { code: "NOT_FOUND" } }))).toBe(false);
		expect(isDraftRejection(new TypeError("Failed to fetch"))).toBe(false);
		expect(isDraftRejection(null)).toBe(false);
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
