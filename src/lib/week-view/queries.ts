import "server-only";

import { LogStatus } from "@prisma/client";

import { type DateFormat, DEFAULT_DATE_FORMAT, DEFAULT_TIME_FORMAT, type TimeFormat } from "@/lib/formatDate";
import { prisma } from "@/lib/prisma";
import { taskPerformedAtWhere } from "@/lib/taskPerformedAt";
import { DEFAULT_TIME_ZONE } from "@/lib/timeZones";
import { buildWeekViewTimeline, type WeekViewRange } from "@/lib/week-view/buildTimeline";

export const getWeekViewHouseholdSettings = async (householdId: string) => {
	const household = await prisma.household.findUnique({
		where: { id: householdId },
		select: {
			timeZone: true,
			dateFormat: true,
			timeFormat: true,
		},
	});

	return {
		timeZone: household?.timeZone ?? DEFAULT_TIME_ZONE,
		dateFormat: household?.dateFormat ?? DEFAULT_DATE_FORMAT,
		timeFormat: household?.timeFormat ?? DEFAULT_TIME_FORMAT,
	} satisfies {
		dateFormat: DateFormat;
		timeFormat: TimeFormat;
		timeZone: string;
	};
};

export const getWeekViewData = async ({
	householdId,
	range,
	userId,
	saveToQuickLogForUserId,
	dateFormat,
	timeFormat,
	timeZone,
}: {
	householdId: string;
	range: WeekViewRange;
	userId: string;
	saveToQuickLogForUserId?: string;
	dateFormat: DateFormat;
	timeFormat: TimeFormat;
	timeZone: string;
}) => {
	const completedLogs = await prisma.pointLog.findMany({
		where: {
			householdId,
			...(userId === "all" ? {} : { userId }),
			kind: { in: ["PRESET", "TIMED"] },
			revertedAt: null,
			status: { in: [LogStatus.PENDING, LogStatus.APPROVED] },
			...taskPerformedAtWhere({
				gte: range.start,
				lt: range.end,
			}),
		},
		select: {
			id: true,
			description: true,
			points: true,
			status: true,
			duration: true,
			createdAt: true,
			performedAt: true,
			assignedTaskId: true,
			assignedTask: {
				select: { assignedTo: { select: { id: true, name: true, email: true } } },
			},
			occurrenceAssigneeSnapshot: {
				select: { assignedTo: { select: { id: true, name: true, email: true } } },
			},
			preset: { select: { id: true, createdById: true, archivedAt: true, showInQuickLog: true } },
			user: { select: { id: true, name: true, email: true } },
		},
	});
	return {
		range,
		timeZone,
		dateFormat,
		timeFormat,
		...buildWeekViewTimeline({
			completedLogs,
			saveToQuickLogForUserId,
		}),
	};
};
