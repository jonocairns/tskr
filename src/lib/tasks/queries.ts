import "server-only";

import { computeAssignedTaskState, isAssignedTaskInWindow } from "@/lib/assignedTasks";
import { buildAssignedTaskEntries, getTaskTimingRefreshAt } from "@/lib/dashboard/assigned";
import { mapPresetSummaries } from "@/lib/dashboard/presets";
import { getHouseholdAssignedTasks } from "@/lib/dashboard/queries";
import { applyUserPresetOrdering } from "@/lib/presetTaskOrdering";
import { getSharedPresetWhere } from "@/lib/presetVisibility";
import { prisma } from "@/lib/prisma";
import { canEditOwnTaskTiming } from "@/lib/taskTiming";

export const getTaskSuggestions = (householdId: string, db: Pick<typeof prisma, "presetTask"> = prisma) =>
	db.presetTask.findMany({
		where: getSharedPresetWhere(householdId),
		select: { id: true, label: true },
		orderBy: [{ label: "asc" }, { id: "asc" }],
	});

export const getTasksTodoPageData = async ({
	householdId,
	actingUserId,
	userId,
	now = new Date(),
	timeZone,
	db,
}: {
	householdId: string;
	actingUserId: string;
	userId: string;
	now?: Date;
	timeZone: string;
	db?: Pick<typeof prisma, "assignedTask">;
}) => {
	const tasks = await getHouseholdAssignedTasks(householdId, { now, db });
	const filtered = tasks.filter(
		(task) => userId === "all" || task.assignedToId === userId || task.assignedToId === null,
	);
	return {
		entries: buildAssignedTaskEntries({
			tasks: filtered,
			userId: actingUserId,
			groupRelativeToUserId: userId === "all" ? undefined : userId,
			now,
			timeZone,
		}),
		refreshAt: getTaskTimingRefreshAt(filtered, now),
		hiddenOwnTasks: tasks
			.filter(
				(task) =>
					canEditOwnTaskTiming(task, actingUserId) &&
					(task.availableAt || task.expiresAt) &&
					!isAssignedTaskInWindow(task, now),
			)
			.map((task) => ({ id: task.id, label: task.preset.label })),
	};
};

export const getTasksTodoData = async (args: Parameters<typeof getTasksTodoPageData>[0]) =>
	(await getTasksTodoPageData(args)).entries;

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
			where: getSharedPresetWhere(householdId),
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
		getHouseholdAssignedTasks(householdId, { now, manage: true }),
	]);

	const presetSummaries = mapPresetSummaries(applyUserPresetOrdering(presets, presetOrders));
	const assignedTaskEntries = assignedTasks.map((task) => ({
		id: task.id,
		presetId: task.presetId,
		presetLabel: task.preset.label,
		isScheduled: Boolean(task.schedule),
		legacyCadenceEnded: Boolean(task.cadenceEndsAt && task.cadenceEndsAt <= now),
		assigneeId: task.assignedTo?.id ?? null,
		assigneeName: task.assignedTo?.name ?? null,
		assigneeEmail: task.assignedTo?.email ?? null,
		cadenceTarget: task.cadenceTarget,
		cadenceIntervalMinutes: task.cadenceIntervalMinutes,
		isRecurring: task.isRecurring,
		assignedAt: task.assignedAt.toISOString(),
		progress: {
			completed: computeAssignedTaskState({ task, logs: task.logs, now, timeZone }).progress,
			target: Math.max(task.cadenceTarget, 1),
			isRecurring: task.isRecurring,
		},
	}));

	return { members, presets: presetSummaries, tasks: assignedTaskEntries };
};
