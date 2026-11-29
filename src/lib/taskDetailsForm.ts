import { Temporal } from "@js-temporal/polyfill";
import { ANY_TIME, addDays } from "@/lib/taskPickers";
import { resolveTaskLocal, type TaskTimingInput } from "@/lib/taskTiming";
import { type KeptOpening, withDefaultOpening } from "@/lib/taskTimingForm";

// The task details editor for one task or one scheduled turn (scope `occurrence`) holds the timing as choices
// relative to the Due date, so moving the date keeps "the day before from 18:00" meaning the same thing.
// A null time or date is a choice the member hasn't finished (for example Other date… before a date is picked).
export type ShowChoice =
	| { kind: "default" }
	| { kind: "midnight" }
	| { kind: "dayBefore"; time: string | null }
	| { kind: "date"; local: string | null };
export type AtChoice =
	| { kind: "none" }
	| { kind: "dueDay"; time: string | null }
	| { kind: "date"; local: string | null };
export type ExpiresChoice = { kind: "none" } | { kind: "due" } | { kind: "date"; local: string | null };

export type OccurrenceDraft = {
	dueDate: string | null;
	dueTime: string | null;
	show: ShowChoice;
	at: AtChoice;
	expires: ExpiresChoice;
};

const datePart = (local: string) => local.slice(0, 10);
const timePart = (local: string) => local.slice(11, 16);

// A scheduled turn's Shows field defaults to the opening it already has ("As planned"), so it always decodes to the
// default; the encoder resolves that default with `withDefaultOpening`. A one-off's default is "Now" (no opening).
export const decodeOccurrenceDraft = (local: TaskTimingInput, scheduled: boolean): OccurrenceDraft => {
	const dueDate = local.by ? datePart(local.by) : null;
	const show = (): ShowChoice => {
		if (scheduled || !local.show) return { kind: "default" };
		if (dueDate && local.show === `${dueDate}T00:00`) return { kind: "midnight" };
		if (dueDate && datePart(local.show) === addDays(dueDate, -1))
			return { kind: "dayBefore", time: timePart(local.show) };
		return { kind: "date", local: local.show };
	};
	return {
		dueDate,
		dueTime: local.by ? timePart(local.by) : null,
		show: show(),
		at: !local.at
			? { kind: "none" }
			: dueDate && datePart(local.at) === dueDate
				? { kind: "dueDay", time: timePart(local.at) }
				: { kind: "date", local: local.at },
		expires: !local.expires
			? { kind: "none" }
			: local.expires === local.by
				? { kind: "due" }
				: { kind: "date", local: local.expires },
	};
};

export const encodeOccurrenceDraft = (draft: OccurrenceDraft, scheduled: boolean, kept: KeptOpening | null = null) => {
	const { dueDate } = draft;
	const by = dueDate ? `${dueDate}T${draft.dueTime ?? ANY_TIME}` : null;
	const show =
		draft.show.kind === "midnight"
			? dueDate && `${dueDate}T00:00`
			: draft.show.kind === "dayBefore"
				? dueDate && draft.show.time && `${addDays(dueDate, -1)}T${draft.show.time}`
				: draft.show.kind === "date"
					? draft.show.local
					: null;
	const at =
		draft.at.kind === "dueDay"
			? dueDate && draft.at.time && `${dueDate}T${draft.at.time}`
			: draft.at.kind === "date"
				? draft.at.local
				: null;
	const expires = draft.expires.kind === "due" ? by : draft.expires.kind === "date" ? draft.expires.local : null;
	return withDefaultOpening({ show: show || null, at: at || null, by, expires }, scheduled, kept);
};

const sameChoice = (left: object, right: object) => JSON.stringify(left) === JSON.stringify(right);

export const sameOccurrenceDraft = (left: OccurrenceDraft, right: OccurrenceDraft) =>
	left.dueDate === right.dueDate &&
	left.dueTime === right.dueTime &&
	sameChoice(left.show, right.show) &&
	sameChoice(left.at, right.at) &&
	sameChoice(left.expires, right.expires);

// Untouched timing goes back byte-for-byte, so the server keeps the stored values (and any series versions).
export const getOccurrenceTimingForSave = ({
	draft,
	initialDraft,
	initialLocal,
	scheduled,
	kept,
}: {
	draft: OccurrenceDraft;
	initialDraft: OccurrenceDraft;
	initialLocal: TaskTimingInput;
	scheduled: boolean;
	kept: KeptOpening | null;
}) => (sameOccurrenceDraft(draft, initialDraft) ? initialLocal : encodeOccurrenceDraft(draft, scheduled, kept));

export type TimingField = "show" | "at" | "by" | "expires";
export type TimingProblem =
	| "showAfterPlanned"
	| "showAfterDue"
	| "plannedAfterDue"
	| "closesBeforeShow"
	| "closesBeforeDue"
	| "closesBeforePlanned";

// The order rules from `isValidTaskTiming`, each named on the field that the member changes to fix it.
// Returns at most one problem per field, in block order.
export const getTimingProblems = (timing: TaskTimingInput, timeZone: string) => {
	const resolve = (value: string | null) => (value ? resolveTaskLocal(value, timeZone).getTime() : null);
	const show = resolve(timing.show);
	const at = resolve(timing.at);
	const by = resolve(timing.by);
	const expires = resolve(timing.expires);
	const problems = new Map<TimingField, TimingProblem>();
	const add = (field: TimingField, problem: TimingProblem) => {
		if (!problems.has(field)) problems.set(field, problem);
	};
	if (at !== null && by !== null && at > by) add("at", "plannedAfterDue");
	if (show !== null && by !== null && show > by) add("show", "showAfterDue");
	if (show !== null && at !== null && show > at) add("show", "showAfterPlanned");
	if (expires !== null) {
		if (by !== null && expires < by) add("expires", "closesBeforeDue");
		if (at !== null && expires <= at) add("expires", "closesBeforePlanned");
		if (show !== null && expires <= show) add("expires", "closesBeforeShow");
	}
	const order: TimingField[] = ["by", "show", "at", "expires"];
	return order.flatMap((field) => {
		const problem = problems.get(field);
		return problem ? [{ field, problem }] : [];
	});
};

// The rule a repeat follows, read from its interval and the day it's due.
export type RepeatRule =
	| { kind: "daily" }
	| { kind: "weekly"; weekday: number }
	| { kind: "fortnightly"; weekday: number }
	| { kind: "monthly"; day: number }
	| { kind: "quarterly"; day: number }
	| { kind: "yearly"; date: string };

export const getRepeatRule = (interval: number, date: string): RepeatRule | null => {
	const plain = Temporal.PlainDate.from(date);
	switch (interval) {
		case 1440:
			return { kind: "daily" };
		case 10080:
			return { kind: "weekly", weekday: plain.dayOfWeek };
		case 20160:
			return { kind: "fortnightly", weekday: plain.dayOfWeek };
		case 43200:
			return { kind: "monthly", day: plain.day };
		case 129600:
			return { kind: "quarterly", day: plain.day };
		case 525600:
			return { kind: "yearly", date };
		default:
			return null;
	}
};

export const isMonthBasedInterval = (interval: number) => interval >= 43200;

export type ReminderSuggestionKind = "eveningBefore" | "morning" | "evening" | "hourBefore" | "halfHourBefore";

// The one suggested reminder: the first option that is still ahead and falls once the task shows on To do.
// DEADLINE minutes are the wall-clock difference between the due time and the reminder.
export const getReminderSuggestion = ({
	timing,
	timeZone,
	now,
	allowEveningBefore,
}: {
	timing: TaskTimingInput;
	timeZone: string;
	now: Date;
	allowEveningBefore: boolean;
}) => {
	if (!timing.by) return null;
	const due = Temporal.PlainDateTime.from(timing.by);
	const anyTime = timePart(timing.by) === ANY_TIME;
	const date = due.toPlainDate();
	const opens = timing.show ? resolveTaskLocal(timing.show, timeZone).getTime() : null;
	const candidates: { kind: ReminderSuggestionKind; local: Temporal.PlainDateTime }[] = [
		...(allowEveningBefore
			? [{ kind: "eveningBefore" as const, local: date.subtract({ days: 1 }).toPlainDateTime({ hour: 20 }) }]
			: []),
		...(anyTime
			? [
					{ kind: "morning" as const, local: date.toPlainDateTime({ hour: 9 }) },
					{ kind: "evening" as const, local: date.toPlainDateTime({ hour: 20 }) },
				]
			: [
					{ kind: "hourBefore" as const, local: due.subtract({ minutes: 60 }) },
					{ kind: "halfHourBefore" as const, local: due.subtract({ minutes: 30 }) },
				]),
	];
	for (const { kind, local } of candidates) {
		const at = resolveTaskLocal(local, timeZone);
		if (at.getTime() <= now.getTime() || (opens !== null && at.getTime() < opens)) continue;
		return { kind, at, minutes: Math.round(local.until(due).total({ unit: "minutes" })) };
	}
	return null;
};
