import { Temporal } from "@js-temporal/polyfill";
import type { RecapFrequency } from "@prisma/client";
import { z } from "zod";
import { getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import { clockTimeSchema, MINUTE_MS } from "@/lib/taskReminders";
import { resolveTaskLocal } from "@/lib/taskTiming";
import { resolveTimeZone } from "@/lib/timeZones";

export const TASK_RECAP_KIND = "taskRecap";
export const RECAP_WINDOW_MS = 30 * MINUTE_MS;
export const recapFrequencySchema = z.enum(["OFF", "DAILY", "WEEKLY"]);
export const recapPreferenceSchema = z.object({
	frequency: recapFrequencySchema.optional(),
	time: clockTimeSchema.optional(),
	day: z.number().int().min(1).max(7).optional(),
	followOpen: z.boolean().optional(),
	timeZone: z.string().nullable().optional(),
});
export type RecapPreferenceEdit = z.infer<typeof recapPreferenceSchema>;

type RecapSchedule = {
	recapFrequency: RecapFrequency;
	recapTime: string;
	recapDay: number;
	recapTimeZone: string | null;
	recapScheduleUpdatedAt: Date | null;
};

export const getDueTaskRecap = (settings: RecapSchedule, now: Date, householdZone: string) => {
	const { recapFrequency: frequency, recapTime, recapDay, recapTimeZone, recapScheduleUpdatedAt } = settings;
	if (frequency === "OFF") return null;
	const timeZone = resolveTimeZone(recapTimeZone ?? householdZone);
	const localNow = Temporal.Instant.fromEpochMilliseconds(+now).toZonedDateTimeISO(timeZone);
	const today = localNow.toPlainDate();
	// Yesterday can still be due if a gap resolved its wall time into today.
	const dates =
		+now - localNow.startOfDay().epochMilliseconds < RECAP_WINDOW_MS ? [today.subtract({ days: 1 }), today] : [today];
	for (const date of dates) {
		if (frequency === "WEEKLY" && date.dayOfWeek !== recapDay) continue;
		const scheduledAt = resolveTaskLocal(date.toPlainDateTime(recapTime), timeZone);
		if (scheduledAt > now || (recapScheduleUpdatedAt && scheduledAt < recapScheduleUpdatedAt)) continue;

		const resolvedDate = Temporal.Instant.fromEpochMilliseconds(+scheduledAt)
			.toZonedDateTimeISO(timeZone)
			.toPlainDate();
		const expiresAt = new Date(
			Math.min(
				+scheduledAt + RECAP_WINDOW_MS,
				resolvedDate.add({ days: 1 }).toZonedDateTime(timeZone).epochMilliseconds,
			),
		);
		if (expiresAt <= now) continue;

		const periodStart = frequency === "WEEKLY" ? date.subtract({ days: date.dayOfWeek - 1 }) : date;
		return { frequency, scheduledAt, expiresAt, periodKey: `${frequency}:${periodStart}` };
	}
	return null;
};

export const getRecapTaskLogicalKey = (
	periodKey: string,
	task: { id: string; isRecurring: boolean; cadenceIntervalMinutes: number },
	now: Date,
	householdZone: string,
) => {
	const cycle = task.isRecurring
		? getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, householdZone).periodStart.toISOString()
		: "";
	return `${periodKey}:${task.id}:${cycle}`;
};

export const isUntimedRecapTask = (task: {
	availableAt: Date | null;
	intendedAt: Date | null;
	dueAt: Date | null;
	expiresAt: Date | null;
	occurrenceScheduleId: string | null;
	schedule: object | null;
	reminder: { mode: string } | null;
}) =>
	!task.availableAt &&
	!task.intendedAt &&
	!task.dueAt &&
	!task.expiresAt &&
	!task.occurrenceScheduleId &&
	!task.schedule &&
	(!task.reminder || task.reminder.mode === "OFF");
