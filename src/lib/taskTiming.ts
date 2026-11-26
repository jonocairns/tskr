import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

export const localDateTimeSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
	.refine((value) => {
		try {
			const local = Temporal.PlainDateTime.from(value);
			return local.year >= 1970 && local.year <= 9998;
		} catch {
			return false;
		}
	});

export const taskTimingSchema = z.object({
	show: localDateTimeSchema.nullable(),
	at: localDateTimeSchema.nullable(),
	by: localDateTimeSchema.nullable(),
	expires: localDateTimeSchema.nullable(),
});

export type TaskTimingInput = z.infer<typeof taskTimingSchema>;

export const TASK_SCHEDULE_INTERVALS = [1440, 10080, 20160, 43200, 129600, 525600] as const;
export const taskScheduleIntervalSchema = z.literal(TASK_SCHEDULE_INTERVALS);
export type TaskScheduleInterval = z.infer<typeof taskScheduleIntervalSchema>;

export const toTaskLocal = (date: Date, timeZone: string) =>
	Temporal.Instant.fromEpochMilliseconds(date.getTime())
		.toZonedDateTimeISO(timeZone)
		.toPlainDateTime()
		.toString({ smallestUnit: "minute" });

export const resolveTaskLocal = (value: string | Temporal.PlainDateTime, timeZone: string) => {
	const local = Temporal.PlainDateTime.from(value);
	const earlier = local.toZonedDateTime(timeZone, { disambiguation: "earlier" });
	if (earlier.toPlainDateTime().equals(local)) {
		// Both existing times and folds use the first instant.
		return new Date(earlier.epochMilliseconds);
	}
	// In a gap the next transition is the first valid wall time, including half-hour and date-line gaps.
	const firstValid = earlier.getTimeZoneTransition("next");
	if (!firstValid) throw new RangeError("Cannot resolve household task time");
	return new Date(firstValid.epochMilliseconds);
};

export const resolveTaskTiming = (timing: TaskTimingInput, timeZone: string) => {
	const resolve = (local: string | null) => (local ? resolveTaskLocal(local, timeZone) : null);
	return {
		availableAt: resolve(timing.show),
		intendedAt: resolve(timing.at),
		dueAt: resolve(timing.by),
		expiresAt: resolve(timing.expires),
		hasExplicitExpiry: Boolean(timing.expires),
	};
};

export type ResolvedTaskTiming = ReturnType<typeof resolveTaskTiming>;

export const isValidTaskTiming = ({ availableAt, intendedAt, dueAt, expiresAt }: ResolvedTaskTiming) =>
	(!availableAt || !intendedAt || availableAt <= intendedAt) &&
	(!availableAt || !dueAt || availableAt <= dueAt) &&
	(!intendedAt || !dueAt || intendedAt <= dueAt) &&
	(!expiresAt ||
		((!availableAt || availableAt < expiresAt) &&
			(!dueAt || dueAt <= expiresAt) &&
			(!intendedAt || intendedAt < expiresAt)));

export const getTaskUrgency = (task: {
	dueAt?: Date | null;
	intendedAt?: Date | null;
	expiresAt?: Date | null;
	availableAt?: Date | null;
}) => (task.dueAt ?? task.intendedAt ?? task.expiresAt ?? task.availableAt)?.getTime() ?? Infinity;

export const canEditOwnTaskTiming = (
	task: {
		assignedById?: string | null;
		assignedToId?: string | null;
		isRecurring: boolean;
		occurrenceScheduleId?: string | null;
		repeatAfterCompletion?: boolean;
		completionRepeatFromId?: string | null;
		schedule?: object | null;
	},
	userId: string,
) =>
	!task.isRecurring &&
	!task.occurrenceScheduleId &&
	!task.repeatAfterCompletion &&
	!task.completionRepeatFromId &&
	!task.schedule &&
	task.assignedToId === userId &&
	task.assignedById === userId;
