import { Temporal } from "@js-temporal/polyfill";
import { getDefaultScheduleOpening } from "@/lib/taskSchedule";
import { resolveTaskLocal, type TaskTimingInput } from "@/lib/taskTiming";

type MoreTiming = Partial<Record<"at" | "show" | "expires", TaskTimingInput["at"]>>;

// The less common fields stay folded away until one of them holds a value.
export const hasMoreTiming = ({ at, show, expires }: MoreTiming) => Boolean(at || show || expires);

// Calendar work with no chosen visibility opens at midnight of its At or By date, and that default is what gets stored.
// Show it as an empty field so it reads as the default it is.
export const foldDefaultOpening = (local: TaskTimingInput, scheduled: boolean) =>
	scheduled && local.show && local.show === getDefaultScheduleOpening({ ...local, show: null })
		? { ...local, show: null }
		: local;

// The opening one occurrence already has. `cutoff` is the default cutoff the server keeps with that opening, or null
// when the stored cutoff was chosen by the member and clearing it lets the server work out a new one.
export type KeptOpening = { local: string; timeZone: string; cutoff: Date | null };

// Whether one occurrence keeps its stored opening, and if not, why: the new At or By falls before that opening, or
// reaches the cutoff that comes with it. Mirrors the order checks the server applies when the opening is unchanged
// (`isValidTaskTiming`).
export const getKeptOpeningOutcome = (
	{ at, by, expires }: TaskTimingInput,
	{ local, timeZone, cutoff }: KeptOpening,
) => {
	const resolve = (value: string | Temporal.PlainDateTime) => resolveTaskLocal(value, timeZone).getTime();
	const opens = resolve(local);
	const planned = at ? resolve(at) : null;
	const due = by ? resolve(by) : null;
	if ((planned !== null && opens > planned) || (due !== null && opens > due)) return "beforeOpening" as const;
	// A cutoff the member entered replaces the stored one.
	if (expires) return "kept" as const;
	// Every repeat lasts at least a day, so a new default cutoff is never earlier than that.
	const closes = cutoff?.getTime() ?? resolve(Temporal.PlainDateTime.from(local).add({ days: 1 }));
	return (planned !== null && planned >= closes) || (due !== null && due > closes)
		? ("afterCutoff" as const)
		: ("kept" as const);
};

const keepsOpening = (timing: TaskTimingInput, kept: KeptOpening) => getKeptOpeningOutcome(timing, kept) === "kept";

// An empty visibility field on calendar work resolves to the opening the server would derive. One occurrence keeps
// the opening it already has, so moving its deadline does not hide open work or shift its cutoff. That opening gives
// way to the default once the new At or By time falls before it, or reaches the cutoff that comes with it.
export const withDefaultOpening = (timing: TaskTimingInput, scheduled: boolean, kept: KeptOpening | null = null) => {
	if (!scheduled || timing.show) return timing;
	return { ...timing, show: kept && keepsOpening(timing, kept) ? kept.local : getDefaultScheduleOpening(timing) };
};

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
