import "server-only";

import { computeAssignedTaskState, getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import { buildAssignedTaskEntries } from "@/lib/dashboard/assigned";
import { mapPresetSummaries } from "@/lib/dashboard/presets";
import { getHouseholdAssignedTasks } from "@/lib/dashboard/queries";
import { DURATION_KEYS, type DurationKey, getBucketPoints } from "@/lib/points";
import { normalizePresetIconKey } from "@/lib/presetIcons";
import { applyUserPresetOrdering } from "@/lib/presetTaskOrdering";
import { prisma } from "@/lib/prisma";

export const getTasksTodoData = async ({
	householdId,
	actingUserId,
	userId,
	now = new Date(),
	timeZone,
}: {
	householdId: string;
	actingUserId: string;
	userId: string;
	now?: Date;
	timeZone: string;
}) => {
	const tasks = await getHouseholdAssignedTasks(householdId);
	return buildAssignedTaskEntries({
		tasks: tasks.filter((task) => userId === "all" || task.assignedToId === userId || task.assignedToId === null),
		userId: actingUserId,
		groupRelativeToUserId: userId === "all" ? undefined : userId,
		now,
		timeZone,
	});
};

// The page resolves the viewer's role before selecting this management-only loader.
export const getTasksManageData = async ({
	householdId,
	userId,
	timeZone,
	now = new Date(),
}: {
	householdId: string;
	userId: string;
	timeZone: string;
	now?: Date;
}) => {
	const [members, presets, presetOrders, assignedTasks] = await Promise.all([
		prisma.user.findMany({
			where: { memberships: { some: { householdId } } },
			select: { id: true, name: true, email: true },
			orderBy: { createdAt: "asc" },
		}),
		prisma.presetTask.findMany({
			where: { householdId, isShared: true, archivedAt: null },
			orderBy: { createdAt: "asc" },
			select: {
				id: true,
				label: true,
				bucket: true,
				templateKey: true,
				iconKey: true,
				isShared: true,
				createdById: true,
				approvalOverride: true,
				createdAt: true,
			},
		}),
		prisma.presetTaskOrder.findMany({
			where: { householdId, userId },
			select: {
				presetId: true,
				sortOrder: true,
			},
		}),
		getHouseholdAssignedTasks(householdId),
	]);

	const presetSummaries = mapPresetSummaries(applyUserPresetOrdering(presets, presetOrders));
	const assignedTaskEntries = assignedTasks.map((task) => {
		const state = computeAssignedTaskState({ task, logs: task.logs, now, timeZone });
		const period = getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone);
		// Matches To do: a fulfilled cycle with a pending completion is awaiting approval, otherwise done.
		const hasPendingCompletion = task.logs.some(
			(log) =>
				log.status === "PENDING" &&
				(!task.isRecurring || (log.createdAt >= period.periodStart && log.createdAt < period.periodEnd)),
		);
		const cycleState: "open" | "done" | "awaitingApproval" = state.isActive
			? "open"
			: hasPendingCompletion
				? "awaitingApproval"
				: "done";
		const bucket = DURATION_KEYS.includes(task.preset.bucket as DurationKey)
			? (task.preset.bucket as DurationKey)
			: "QUICK";
		return {
			id: task.id,
			presetId: task.presetId,
			presetLabel: task.preset.label,
			iconKey: normalizePresetIconKey(task.preset.iconKey),
			points: getBucketPoints(bucket),
			assigneeId: task.assignedTo?.id ?? null,
			assigneeName: task.assignedTo?.name ?? null,
			assigneeEmail: task.assignedTo?.email ?? null,
			cadenceTarget: task.cadenceTarget,
			cadenceIntervalMinutes: task.cadenceIntervalMinutes,
			isRecurring: task.isRecurring,
			assignedAt: task.assignedAt.toISOString(),
			progress: {
				completed: state.progress,
				target: Math.max(task.cadenceTarget, 1),
				isRecurring: task.isRecurring,
			},
			cycleState,
		};
	});

	return { members, presets: presetSummaries, tasks: assignedTaskEntries };
};
