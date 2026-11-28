import { createLatestRunner, hasMoreTiming } from "@/lib/taskTimingForm";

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
