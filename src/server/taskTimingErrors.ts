import "server-only";

import { TRPCError } from "@trpc/server";
import type { TaskTimingErrorCode } from "@/lib/appErrorCodes";

// Production replaces BAD_REQUEST text with "Invalid request", so the code carries the reason to the client's copy.
export const timingError = (appErrorCode: TaskTimingErrorCode, message: string) =>
	new TRPCError({ code: "BAD_REQUEST", message, cause: { appErrorCode } });
