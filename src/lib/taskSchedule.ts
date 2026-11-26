import { Temporal } from "@js-temporal/polyfill";
import type { TaskScheduleVersion } from "@prisma/client";
import { resolveTaskLocal, resolveTaskTiming, type TaskTimingInput, toTaskLocal } from "@/lib/taskTiming";

export type TaskScheduleTemplate = Omit<TaskScheduleVersion, "scheduleId">;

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
			timing.expiresAt ??
			resolveTaskLocal(getTaskScheduleLocal(followingTemplate, position + 1).show, followingTemplate.timeZone),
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
	const opening = (candidate: number) =>
		resolveTaskLocal(getTaskScheduleLocal(template, candidate).show, template.timeZone);
	// A fold can rewind the local date after the next position has already opened.
	if (opening(position + 1) <= at) return position + 1;
	return opening(position) > at ? position - 1 : position;
};

export const getDefaultScheduleOpening = ({ show, at, by }: TaskTimingInput) =>
	show ?? (at || by ? `${(at ?? by)?.slice(0, 10)}T00:00` : null);
