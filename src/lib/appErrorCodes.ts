export const appErrorCodes = [
	"INVALID_INPUT",
	"REWARD_CLAIM_LIMIT_REACHED",
	"AMBIGUOUS_TASK_OCCURRENCE",
	"TASK_OCCURRENCE_CHANGED",
	"TASK_OCCURRENCE_UNAVAILABLE",
	"TASK_TIMING_ORDER",
	"TASK_TIMING_PAST_CUTOFF",
	"TASK_TIMING_NEEDS_TIME",
	"TASK_TIMING_OUTSIDE_INTERVAL",
	"TASK_TIMING_PAST",
	"TASK_TIMING_INTERVAL_REQUIRED",
	"TASK_TIMING_SERIES_CHANGED",
	"TASK_TIMING_NO_UPCOMING",
	"TASK_TIMING_LOCKED",
	"TASK_TIMING_UNAVAILABLE",
	"TASK_TIMING_NOT_REASSIGNABLE",
	"TASK_TIMING_NOT_SKIPPABLE",
	"TASK_TIMING_MEMBERS",
	"TASK_TIMING_REMINDER_NEEDS_DEADLINE",
	"TASK_TIMING_REMINDER_NEEDS_RECIPIENT",
	"UNAUTHORIZED",
	"FORBIDDEN",
	"NOT_FOUND",
	"CONFLICT",
	"RATE_LIMITED",
	"INTERNAL_SERVER_ERROR",
] as const;

export type AppErrorCode = (typeof appErrorCodes)[number];
// Reasons a task details edit was turned down, each with its own copy in `getErrorMessage`.
export type TaskTimingErrorCode = Extract<AppErrorCode, `TASK_TIMING_${string}`>;

const appErrorCodeSet = new Set<AppErrorCode>(appErrorCodes);

export const isAppErrorCode = (value: unknown): value is AppErrorCode =>
	typeof value === "string" && appErrorCodeSet.has(value as AppErrorCode);

export const isTaskTimingErrorCode = (value: unknown): value is TaskTimingErrorCode =>
	isAppErrorCode(value) && value.startsWith("TASK_TIMING_");

export const getFallbackAppErrorCode = (trpcCode?: string): AppErrorCode => {
	switch (trpcCode) {
		case "BAD_REQUEST":
		case "PARSE_ERROR":
		case "UNPROCESSABLE_CONTENT":
			return "INVALID_INPUT";
		case "UNAUTHORIZED":
			return "UNAUTHORIZED";
		case "FORBIDDEN":
			return "FORBIDDEN";
		case "NOT_FOUND":
			return "NOT_FOUND";
		case "CONFLICT":
			return "CONFLICT";
		case "TOO_MANY_REQUESTS":
			return "RATE_LIMITED";
		default:
			return "INTERNAL_SERVER_ERROR";
	}
};
