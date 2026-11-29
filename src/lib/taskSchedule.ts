import { Temporal } from "@js-temporal/polyfill";
import type { TaskScheduleVersion } from "@prisma/client";
import { resolveTaskLocal, resolveTaskTiming, type TaskTimingInput, toTaskLocal } from "@/lib/taskTiming";

export type TaskScheduleTemplate = Omit<TaskScheduleVersion, "scheduleId" | "rotation">;

const calendarIntervals = new Map([
	[43200, 1],
	[129600, 3],
	[525600, 12],
]);

export const advanceTaskScheduleLocal = (local: string, interval: number, count: number) => {
	const months = calendarIntervals.get(interval);
	const anchor = Temporal.PlainDateTime.from(local);
	return anchor.add(months ? { months: months * count } : { days: (interval / 1440) * count });
};

export const getTaskScheduleLocal = (template: TaskScheduleTemplate, position: number) => {
	const anchor = Temporal.PlainDateTime.from(template.opensLocal);
	const opens = advanceTaskScheduleLocal(template.opensLocal, template.interval, position - template.anchorPosition);
	// Keep overnight visibility/deadline offsets intact when a monthly anchor is clamped to a shorter month.
	const shift = (value: string | null) =>
		value ? opens.add(anchor.until(Temporal.PlainDateTime.from(value))).toString({ smallestUnit: "minute" }) : null;
	return {
		show: opens.toString({ smallestUnit: "minute" }),
		at: shift(template.atLocal),
		by: shift(template.dueLocal),
		expires: shift(template.expiresLocal),
	};
};

export const getTaskScheduleOpening = (template: TaskScheduleTemplate, position: number) =>
	resolveTaskLocal(getTaskScheduleLocal(template, position).show, template.timeZone);

// A default cutoff follows the next opening, but never closes a turn before its deadline (or planned time).
export const getDefaultOccurrenceCutoff = (
	nextOpening: Date,
	{ dueAt, intendedAt }: { dueAt: Date | null; intendedAt: Date | null },
) => {
	const deadline = dueAt ?? intendedAt;
	const cutoff = deadline && deadline > nextOpening ? deadline : nextOpening;
	// A planned time must stay strictly before its cutoff.
	return intendedAt?.getTime() === cutoff.getTime() ? new Date(cutoff.getTime() + 60_000) : cutoff;
};

export const getTaskScheduleTiming = (
	template: TaskScheduleTemplate,
	position: number,
	followingTemplate = template,
) => {
	const local = getTaskScheduleLocal(template, position);
	const timing = resolveTaskTiming(local, template.timeZone);
	return {
		...timing,
		expiresAt:
			timing.expiresAt ?? getDefaultOccurrenceCutoff(getTaskScheduleOpening(followingTemplate, position + 1), timing),
	};
};

// Position of the latest canonical opening at or before an instant, possibly before the series began.
export const getTaskSchedulePosition = (template: TaskScheduleTemplate, at: Date) => {
	const local = Temporal.PlainDateTime.from(toTaskLocal(at, template.timeZone));
	const anchor = Temporal.PlainDateTime.from(template.opensLocal);
	const months = calendarIntervals.get(template.interval);
	const distance = months
		? ((local.year - anchor.year) * 12 + local.month - anchor.month) / months
		: anchor.toPlainDate().until(local.toPlainDate()).days / (template.interval / 1440);
	const position = template.anchorPosition + Math.floor(distance);
	// A fold can rewind the local date after the next position has already opened.
	if (getTaskScheduleOpening(template, position + 1) <= at) return position + 1;
	return getTaskScheduleOpening(template, position) > at ? position - 1 : position;
};

export const getDefaultScheduleOpening = ({ show, at, by }: TaskTimingInput) =>
	show ?? (at || by ? `${(at ?? by)?.slice(0, 10)}T00:00` : null);
