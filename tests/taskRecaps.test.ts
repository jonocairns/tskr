import { getDueTaskRecap } from "@/lib/taskRecaps";

const daily = {
	recapFrequency: "DAILY",
	recapTime: "02:30",
	recapDay: 7,
	recapTimeZone: "America/New_York",
	recapScheduleUpdatedAt: null,
} as const;

test("a DST gap starts at the first valid instant and the delivery window is half-open", () => {
	const at = (date: string) => getDueTaskRecap(daily, new Date(date), "Pacific/Auckland");
	expect(at("2026-03-08T06:59:59Z")).toBeNull();
	expect(at("2026-03-08T07:00:00Z")).toMatchObject({
		periodKey: "DAILY:2026-03-08",
		scheduledAt: new Date("2026-03-08T07:00:00Z"),
		expiresAt: new Date("2026-03-08T07:30:00Z"),
	});
	expect(at("2026-03-08T07:29:59Z")).not.toBeNull();
	expect(at("2026-03-08T07:30:00Z")).toBeNull();
});

test("a DST fold uses its first instant and cannot reopen the slot an hour later", () => {
	const settings = { ...daily, recapTime: "01:30" };
	expect(getDueTaskRecap(settings, new Date("2026-11-01T05:30:00Z"), "UTC")).toMatchObject({
		scheduledAt: new Date("2026-11-01T05:30:00Z"),
	});
	expect(getDueTaskRecap(settings, new Date("2026-11-01T06:30:00Z"), "UTC")).toBeNull();
});

test("weekly keys use Monday in the chosen zone, and daily windows stop at local midnight", () => {
	const weekly = { ...daily, recapFrequency: "WEEKLY", recapDay: 1, recapTime: "00:01", recapTimeZone: null } as const;
	expect(getDueTaskRecap(weekly, new Date("2026-11-29T11:01:00Z"), "Pacific/Auckland")).toMatchObject({
		periodKey: "WEEKLY:2026-11-30",
		scheduledAt: new Date("2026-11-29T11:01:00Z"),
	});
	expect(getDueTaskRecap(weekly, new Date("2026-11-28T11:01:00Z"), "Pacific/Auckland")).toBeNull();
	const lateDay = { ...daily, recapTime: "23:55", recapTimeZone: null };
	expect(getDueTaskRecap(lateDay, new Date("2026-11-29T10:58:00Z"), "Pacific/Auckland")).toMatchObject({
		expiresAt: new Date("2026-11-29T11:00:00Z"),
	});
	expect(getDueTaskRecap(lateDay, new Date("2026-11-29T11:00:00Z"), "Pacific/Auckland")).toBeNull();
});

test.each([
	["DAILY", "DAILY:2027-03-27"],
	["WEEKLY", "WEEKLY:2027-03-22"],
] as const)("a Godthab midnight gap preserves the intended %s period", (recapFrequency, periodKey) => {
	const settings = { ...daily, recapFrequency, recapDay: 6, recapTime: "23:45", recapTimeZone: "America/Godthab" };
	const at = (date: string) => getDueTaskRecap(settings, new Date(date), "UTC");
	const scheduledAt = new Date("2027-03-28T01:00:00Z");
	const expiresAt = new Date("2027-03-28T01:30:00Z");
	expect(at("2027-03-28T00:59:59Z")).toBeNull();
	expect(at("2027-03-28T01:00:00Z")).toMatchObject({ periodKey, scheduledAt, expiresAt });
	expect(at("2027-03-28T01:29:59Z")).toMatchObject({ periodKey });
	expect(at("2027-03-28T01:30:00Z")).toBeNull();
	expect(at("2027-03-28T12:00:00Z")).toBeNull();

	const nextDay = at("2027-03-29T00:45:00Z");
	if (recapFrequency === "DAILY") expect(nextDay).toMatchObject({ periodKey: "DAILY:2027-03-28" });
	else expect(nextDay).toBeNull();
});
