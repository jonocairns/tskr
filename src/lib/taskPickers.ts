import { Temporal } from "@js-temporal/polyfill";

// "Any time" stores the last minute of the day, which the formatter reads as a day alone.
export const ANY_TIME = "23:59";

// Each field supplies its own suggestions to the one TimeSelect; these are the only per-field differences.
export const TIME_SUGGESTIONS = {
	due: [ANY_TIME, "07:00", "09:00", "12:00", "18:00", "20:00", "21:00", "22:00"],
	shows: ["06:00", "12:00", "17:00", "18:00", "19:00", "20:00"],
	planned: ["07:00", "09:00", "12:00", "17:00", "18:00", "20:00"],
	reminder: ["08:00", "09:00", "12:00", "18:00", "19:00", "20:00", "21:00"],
	recap: ["07:00", "08:00", "12:00", "18:00", "19:00", "20:00", "21:00"],
	quietHours: ["21:00", "22:00", "23:00", "06:00", "07:00", "08:00"],
	lateLogging: ["07:00", "09:00", "12:00", "18:00", "20:00", "21:00"],
} as const;

export type TimeDirection = "future" | "past";

// Inserts a stored time that matches no suggestion in time order, so a custom value reads in place.
// "Any time" keeps its place at the front.
const insertInOrder = (suggestions: readonly string[], value: string) => {
	if (suggestions.includes(value)) return [...suggestions];
	const index = suggestions.findIndex((suggestion) => suggestion !== ANY_TIME && suggestion > value);
	if (index === -1) return [...suggestions, value];
	return [...suggestions.slice(0, index), value, ...suggestions.slice(index)];
};

// On today's date, suggestions that have already passed are hidden (or, when logging late, ones still to come).
// The selected value always stays, even when it is in the past.
export const getTimeOptions = ({
	suggestions,
	value,
	isToday,
	nowTime,
	direction = "future",
}: {
	suggestions: readonly string[];
	value: string | null;
	isToday: boolean;
	nowTime: string;
	direction?: TimeDirection;
}) => {
	const all = value ? insertInOrder(suggestions, value) : [...suggestions];
	if (!isToday) return { options: all, hidPast: false };
	const keep = (time: string) =>
		time === value || (direction === "future" ? time > nowTime : time <= nowTime && time !== ANY_TIME);
	const options = all.filter(keep);
	return { options, hidPast: options.length < all.length };
};

export type DayOption = { date: string; relative: "today" | "tomorrow" | "yesterday" | null };

const relativeTo = (today: Temporal.PlainDate, date: Temporal.PlainDate): DayOption["relative"] => {
	const days = today.until(date).days;
	return days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : null;
};

// Seven consecutive days (so every weekday is one tap away), forwards from `start` or backwards from today
// for late logging. A stored date outside the list appears as an extra chip in date order.
export const getDayOptions = ({
	today,
	start = today,
	value,
	direction = "future",
	count = 7,
}: {
	today: string;
	start?: string;
	value: string | null;
	direction?: TimeDirection;
	count?: number;
}) => {
	const base = Temporal.PlainDate.from(today);
	const first = Temporal.PlainDate.from(start);
	const dates = Array.from({ length: count }, (_, index) =>
		direction === "future" ? first.add({ days: index }) : base.subtract({ days: index }),
	);
	if (value && !dates.some((date) => date.toString() === value)) {
		const extra = Temporal.PlainDate.from(value);
		const index = dates.findIndex((date) =>
			direction === "future"
				? Temporal.PlainDate.compare(date, extra) > 0
				: Temporal.PlainDate.compare(date, extra) < 0,
		);
		dates.splice(index === -1 ? dates.length : index, 0, extra);
	}
	return dates.map((date): DayOption => ({ date: date.toString(), relative: relativeTo(base, date) }));
};

// One scheduled turn's day list is centred on its planned day, but never offers days that have passed.
export const getTurnDayWindowStart = (today: string, planned: string | null) => {
	if (!planned) return today;
	const start = Temporal.PlainDate.from(planned).subtract({ days: 3 });
	return Temporal.PlainDate.compare(start, Temporal.PlainDate.from(today)) > 0 ? start.toString() : today;
};

// Household-local "today" and the current wall-clock minute, for the Today rule.
export const getLocalNow = (now: Date, timeZone: string) => {
	const local = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(timeZone).toPlainDateTime();
	return {
		today: local.toPlainDate().toString(),
		time: local.toPlainTime().toString({ smallestUnit: "minute" }),
	};
};

export const addDays = (date: string, days: number) => Temporal.PlainDate.from(date).add({ days }).toString();

// ISO weekday (1 = Monday) of a `YYYY-MM-DD` date.
export const getIsoWeekday = (date: string) => Temporal.PlainDate.from(date).dayOfWeek;

// Formats a `YYYY-MM-DD` date with Intl, independent of the viewer's time zone.
export const formatPlainDate = (date: string, options: Intl.DateTimeFormatOptions, locale = "en-US") => {
	const { year, month, day } = Temporal.PlainDate.from(date);
	return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
		new Date(Date.UTC(year, month - 1, day)),
	);
};

// Formats an `HH:MM` clock time in the household's 12- or 24-hour style.
export const formatClockTime = (time: string, use12Hour: boolean) => {
	if (!use12Hour) return time;
	const [hours, minutes] = time.split(":").map(Number);
	const period = hours < 12 ? "AM" : "PM";
	return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${period}`;
};
