import { TRPCClientError } from "@trpc/client";
import type { AnyRouter } from "@trpc/server";

import { type AppErrorCode, getFallbackAppErrorCode, isAppErrorCode } from "@/lib/appErrorCodes";

type Translator = (key: string, options?: Record<string, unknown>) => string;

const getTrpcAppErrorCode = (error: TRPCClientError<AnyRouter>): AppErrorCode => {
	const rawCode = (error.data as { appErrorCode?: unknown } | undefined)?.appErrorCode;
	if (isAppErrorCode(rawCode)) {
		return rawCode;
	}

	const trpcCode = (error.data as { code?: string } | undefined)?.code;
	return getFallbackAppErrorCode(trpcCode);
};

export const getAppErrorCode = (error: unknown): AppErrorCode | null => {
	if (error instanceof TRPCClientError) {
		return getTrpcAppErrorCode(error);
	}
	return null;
};

const getTranslatedAppError = (code: AppErrorCode, t: Translator) => {
	switch (code) {
		case "INVALID_INPUT":
			return t("INVALID_INPUT");
		case "AMBIGUOUS_TASK_OCCURRENCE":
			return t("Several tasks match this time. Use Did it earlier in Quick log to choose which one to count.");
		case "TASK_OCCURRENCE_CHANGED":
			return t("The matching occurrence changed. Refresh the match and review it before completing.");
		case "TASK_OCCURRENCE_UNAVAILABLE":
			return t("This task is unavailable at that time. Choose another time or refresh the task list.");
		case "TASK_TIMING_ORDER":
			return t("Check the order of the task times.");
		case "TASK_TIMING_PAST_CUTOFF":
			return t("This occurrence closes before that time. Set Expires at to keep it open longer.");
		case "TASK_TIMING_NEEDS_TIME":
			return t("Add at least one of By, At or Show on To do.");
		case "TASK_TIMING_OUTSIDE_INTERVAL":
			return t("Keep the task times within one repeat interval.");
		case "TASK_TIMING_PAST":
			return t("Choose a future time for the series.");
		case "TASK_TIMING_INTERVAL_REQUIRED":
			return t("Choose a repeat interval.");
		case "TASK_TIMING_SERIES_CHANGED":
			return t("The next occurrence changed. Reopen task details.");
		case "TASK_TIMING_NO_UPCOMING":
			return t("There is no upcoming occurrence to edit.");
		case "TASK_TIMING_LOCKED":
			return t("This task can't be rescheduled.");
		case "TASK_TIMING_UNAVAILABLE":
			return t("This task has changed. Reopen task details and try again.");
		case "TASK_TIMING_NOT_REASSIGNABLE":
			return t("This occurrence can't be reassigned.");
		case "TASK_TIMING_NOT_SKIPPABLE":
			return t("This occurrence can't be skipped.");
		case "TASK_TIMING_MEMBERS":
			return t("Choose current household members.");
		case "TASK_TIMING_REMINDER_NEEDS_DEADLINE":
			return t("Add a By time to set a reminder before the deadline.");
		case "TASK_TIMING_REMINDER_NEEDS_RECIPIENT":
			return t("Choose a current member to receive this reminder.");
		case "UNAUTHORIZED":
			return t("UNAUTHORIZED");
		case "FORBIDDEN":
			return t("FORBIDDEN");
		case "NOT_FOUND":
			return t("NOT_FOUND");
		case "CONFLICT":
			return t("CONFLICT");
		case "RATE_LIMITED":
			return t("RATE_LIMITED");
		case "INTERNAL_SERVER_ERROR":
			return t("INTERNAL_SERVER_ERROR");
		default:
			return t("INTERNAL_SERVER_ERROR");
	}
};

export const getErrorMessage = (error: unknown, t: Translator, appErrorCode?: AppErrorCode | null) => {
	const resolvedCode = appErrorCode ?? getAppErrorCode(error);
	if (resolvedCode) {
		return getTranslatedAppError(resolvedCode, t);
	}
	if (error instanceof Error && error.message) {
		return error.message;
	}
	return t("An unexpected error occurred");
};
