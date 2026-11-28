import type { TaskTimingInput } from "@/lib/taskTiming";

type MoreTiming = Partial<Record<"at" | "show" | "expires", TaskTimingInput["at"]>>;

// The less common fields stay folded away until one of them holds a value.
export const hasMoreTiming = ({ at, show, expires }: MoreTiming) => Boolean(at || show || expires);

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
