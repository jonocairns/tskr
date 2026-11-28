import { Temporal } from "@js-temporal/polyfill";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { localDateTimeSchema } from "@/lib/taskTiming";

export type TaskLogTime = { createdAt: Date; performedAt?: Date | null };

export const getTaskPerformedAt = (log: TaskLogTime) => log.performedAt ?? log.createdAt;

// Use with a task-kind filter. Reward accounting continues to use createdAt directly.
export const taskPerformedAtWhere = (range: { gte: Date; lt?: Date; lte?: Date }): Prisma.PointLogWhereInput => ({
	OR: [{ performedAt: range }, { performedAt: null, createdAt: range }],
});

export const performedAtSchema = z.date().min(new Date("1970-01-01T00:00:00Z"));

export const getPerformedAtOptions = (value: string, timeZone: string) => {
	if (!localDateTimeSchema.safeParse(value).success) return [];
	const local = Temporal.PlainDateTime.from(value);
	const first = local.toZonedDateTime(timeZone, { disambiguation: "earlier" });
	// A skipped wall time does not describe when work actually happened.
	if (!first.toPlainDateTime().equals(local)) return [];
	const second = local.toZonedDateTime(timeZone, { disambiguation: "later" });
	const instants = first.equals(second) ? [first] : [first, second];
	return instants.map((instant) => ({ at: new Date(instant.epochMilliseconds), offset: instant.offset }));
};
