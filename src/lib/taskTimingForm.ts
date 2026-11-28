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

// An empty visibility field on calendar work resolves to the opening the server would derive. One occurrence keeps
// the opening it already has (`keptOpening`), so moving its deadline does not hide open work or shift its cutoff. That
// opening gives way to the default only once it would fall after the new At or By time.
export const withDefaultOpening = (timing: TaskTimingInput, scheduled: boolean, keptOpening: string | null = null) => {
	if (!scheduled || timing.show) return timing;
	const { at, by } = timing;
	// Local date-times in one format compare in time order.
	const keeps = keptOpening && !(at && keptOpening > at) && !(by && keptOpening > by);
	return { ...timing, show: keeps ? keptOpening : getDefaultScheduleOpening(timing) };
};

// The server rejects a draft it cannot resolve as a bad request, with a message written for the member.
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
