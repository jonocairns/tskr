import { getDefaultScheduleOpening } from "@/lib/taskSchedule";
import type { TaskTimingInput } from "@/lib/taskTiming";

type MoreTiming = Partial<Record<"at" | "show" | "expires", TaskTimingInput["at"]>>;

// The less common fields stay folded away until one of them holds a value.
export const hasMoreTiming = ({ at, show, expires }: MoreTiming) => Boolean(at || show || expires);

// Calendar work with no chosen visibility opens at midnight of its At or By date, and that default is what gets stored.
// Show it as an empty field so it reads as the default it is.
export const foldDefaultOpening = (local: TaskTimingInput, scheduled: boolean) =>
	scheduled && local.show && local.show === getDefaultScheduleOpening({ ...local, show: null })
		? { ...local, show: null }
		: local;

// Send the default the server would derive, so an untouched form resubmits exactly what was stored.
export const withDefaultOpening = (timing: TaskTimingInput, scheduled: boolean) =>
	scheduled && !timing.show ? { ...timing, show: getDefaultScheduleOpening(timing) } : timing;

// A half-typed draft is rejected as a bad request; anything else is worth telling the member about.
export const isDraftRejection = (error: unknown) =>
	typeof error === "object" &&
	error !== null &&
	"data" in error &&
	(error.data as { code?: unknown } | null)?.code === "BAD_REQUEST";

// Waits for a pause, then reports only the newest request. A failed or skipped run reports null.
export const createLatestRunner = <Result>({
	delayMs,
	run,
	onResult,
}: {
	delayMs: number;
	run: () => Promise<Result | null>;
	onResult: (result: Result | null) => void;
}) => {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let latest = 0;
	const cancel = () => {
		latest += 1;
		clearTimeout(timer);
		timer = undefined;
	};
	const schedule = () => {
		cancel();
		const request = latest;
		timer = setTimeout(async () => {
			let result: Result | null = null;
			try {
				result = await run();
			} catch {
				result = null;
			}
			if (request === latest) onResult(result);
		}, delayMs);
	};
	return { schedule, cancel };
};
