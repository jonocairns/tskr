import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { localDateTimeSchema, resolveTaskLocal, toTaskLocal } from "@/lib/taskTiming";

export type TaskLogTime = { createdAt: Date; performedAt?: Date | null };

export const getTaskPerformedAt = (log: TaskLogTime) => log.performedAt ?? log.createdAt;

// Use with a task-kind filter. Reward accounting continues to use createdAt directly.
export const taskPerformedAtWhere = (range: { gte: Date; lt?: Date }): Prisma.PointLogWhereInput => ({
	OR: [{ performedAt: range }, { performedAt: null, createdAt: range }],
});

export const performedAtSchema = z.date().min(new Date("1970-01-01T00:00:00Z"));

export const parsePerformedAtInput = (value: string, timeZone: string) => {
	if (!localDateTimeSchema.safeParse(value).success) return null;
	const at = resolveTaskLocal(value, timeZone);
	// A skipped wall time does not describe when work actually happened.
	return toTaskLocal(at, timeZone) === value && at < new Date() && performedAtSchema.safeParse(at).success ? at : null;
};
