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
	frequency: recapFrequencySchema,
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
	const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(timeZone).toPlainDate();
	if (frequency === "WEEKLY" && today.dayOfWeek !== recapDay) return null;

	const scheduledAt = resolveTaskLocal(today.toPlainDateTime(recapTime), timeZone);
	if (scheduledAt > now || (recapScheduleUpdatedAt && scheduledAt < recapScheduleUpdatedAt)) return null;

	// Only the current local date is considered, even if yesterday's window overlapped midnight.
	const expiresAt = new Date(
		Math.min(
			scheduledAt.getTime() + RECAP_WINDOW_MS,
			today.add({ days: 1 }).toZonedDateTime(timeZone).epochMilliseconds,
		),
	);
	if (expiresAt <= now) return null;

	const periodStart = frequency === "WEEKLY" ? today.subtract({ days: today.dayOfWeek - 1 }) : today;
	return { frequency, scheduledAt, expiresAt, periodKey: `${frequency}:${periodStart}` };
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
