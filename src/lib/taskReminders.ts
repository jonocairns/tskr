import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import { localDateTimeSchema, resolveTaskLocal, toTaskLocal } from "@/lib/taskTiming";

export const TASK_REMINDER_KIND = "taskReminder";
export const MINUTE_MS = 60_000;
export const TASK_REMINDER_WINDOW_MS = 30 * MINUTE_MS;

export const clockTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const reminderInputSchema = z.discriminatedUnion("mode", [
	z.object({ mode: z.literal("INHERIT") }),
	z.object({ mode: z.literal("OFF") }),
	z.object({ mode: z.literal("EXPLICIT"), local: localDateTimeSchema, openRecipientMemberId: z.string().nullish() }),
	z.object({
		mode: z.literal("DEADLINE"),
		minutes: z.number().int().min(1).max(525600),
		openRecipientMemberId: z.string().nullish(),
	}),
	z.object({
		mode: z.literal("CYCLE"),
		day: z.number().int().min(1).max(366),
		time: clockTimeSchema,
		openRecipientMemberId: z.string().nullish(),
	}),
]);

export type ReminderInput = z.infer<typeof reminderInputSchema>;

type Reminder = {
	mode: "OFF" | "EXPLICIT" | "DEADLINE" | "CYCLE";
	explicitAt: Date | null;
	minutesBeforeDeadline: number | null;
	cycleDay: number | null;
	cycleTime: string | null;
};

type Task = {
	dueAt: Date | null;
	availableAt: Date | null;
	expiresAt: Date | null;
	isRecurring: boolean;
	cadenceIntervalMinutes: number;
	assignedAt?: Date;
	cadenceEndsAt?: Date | null;
};

export const getTaskReminderTiming = (reminder: Reminder, task: Task, now: Date, timeZone: string) => {
	const cycle = task.isRecurring ? getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone) : null;
	const resolveAt = () => {
		if (reminder.mode === "EXPLICIT") return reminder.explicitAt;
		if (reminder.mode === "DEADLINE" && task.dueAt && reminder.minutesBeforeDeadline != null) {
			return new Date(task.dueAt.getTime() - reminder.minutesBeforeDeadline * MINUTE_MS);
		}
		if (reminder.mode === "CYCLE" && cycle && reminder.cycleDay && reminder.cycleTime) {
			const start = Temporal.PlainDateTime.from(toTaskLocal(cycle.periodStart, timeZone));
			const day = start.toPlainDate().add({ days: reminder.cycleDay - 1 });
			return resolveTaskLocal(day.toPlainDateTime(reminder.cycleTime), timeZone);
		}
		return null;
	};

	const at = resolveAt();
	if (!at) return null;

	const start = Math.max(
		task.assignedAt?.getTime() ?? -Infinity,
		task.availableAt?.getTime() ?? -Infinity,
		cycle?.periodStart.getTime() ?? -Infinity,
	);
	const expiresAt = new Date(
		Math.min(
			at.getTime() + TASK_REMINDER_WINDOW_MS,
			task.dueAt?.getTime() ?? Infinity,
			task.expiresAt?.getTime() ?? Infinity,
			task.cadenceEndsAt?.getTime() ?? Infinity,
			cycle?.periodEnd.getTime() ?? Infinity,
		),
	);
	return { at, expiresAt, inWindow: at.getTime() >= start && at < expiresAt, cycleStart: cycle?.periodStart ?? null };
};

export const getTaskReminderLogicalKey = (
	task: { id: string; occurrenceScheduleId: string | null; schedulePosition: number | null },
	cycleStart: Date | null,
) => {
	if (task.occurrenceScheduleId && task.schedulePosition !== null) {
		return `occurrence:${task.occurrenceScheduleId}:${task.schedulePosition}`;
	}
	return cycleStart ? `cycle:${task.id}:${cycleStart.toISOString()}` : `task:${task.id}`;
};
