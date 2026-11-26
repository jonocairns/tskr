import type { RecapFrequency } from "@prisma/client";
import { getMinutesSinceStartOfDayInTimeZone } from "@/lib/timeZones";

export const defaultNotificationPreferences = {
	taskReminders: false,
	householdActivity: true,
	quietFrom: null as string | null,
	quietUntil: null as string | null,
	recapFrequency: "OFF" as RecapFrequency,
	recapTime: "20:00",
	recapDay: 7,
	recapFollowOpen: false,
	recapTimeZone: null as string | null,
};

export const isDuringQuietHours = (
	{ quietFrom, quietUntil }: Pick<typeof defaultNotificationPreferences, "quietFrom" | "quietUntil">,
	at: Date,
	timeZone: string,
) => {
	if (!quietFrom || !quietUntil || quietFrom === quietUntil) return false;
	const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
	const from = minutes(quietFrom);
	const until = minutes(quietUntil);
	const current = getMinutesSinceStartOfDayInTimeZone(at, timeZone);
	return from < until ? from <= current && current < until : current >= from || current < until;
};
