import "server-only";

import { computeAssignedTaskState, getAssignedTaskPeriodBounds, isAssignedTaskInWindow } from "@/lib/assignedTasks";
import { buildAssignedTaskEntries, getTaskTimingRefreshAt } from "@/lib/dashboard/assigned";
import { mapPresetSummaries } from "@/lib/dashboard/presets";
import { getHouseholdAssignedTasks } from "@/lib/dashboard/queries";
import { applyUserPresetOrdering } from "@/lib/presetTaskOrdering";
import { getSharedPresetWhere } from "@/lib/presetVisibility";
import { prisma } from "@/lib/prisma";
import { getRecapTaskLogicalKey, isUntimedRecapTask, TASK_RECAP_KIND } from "@/lib/taskRecaps";
import { getTaskReminderLogicalKey, TASK_REMINDER_KIND } from "@/lib/taskReminders";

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
	reminderId,
	db,
}: {
	householdId: string;
	actingUserId: string;
	userId: string;
	now?: Date;
	timeZone: string;
	reminderId?: string | null;
	db?: Pick<typeof prisma, "assignedTask">;
}) => {
	const [tasks, reminder] = await Promise.all([
		getHouseholdAssignedTasks(householdId, { now, db }),
		reminderId
			? prisma.scheduledPushDelivery.findFirst({
					where: {
						id: reminderId,
						kind: { in: [TASK_REMINDER_KIND, TASK_RECAP_KIND] },
						membership: { householdId, userId: actingUserId },
					},
					select: { kind: true, periodKey: true, items: { select: { taskId: true, logicalKey: true } } },
				})
			: null,
	]);
	const filtered = tasks.filter(
		(task) => userId === "all" || task.assignedToId === userId || task.assignedToId === null,
	);
	const getEntries = (rows: typeof tasks) =>
		buildAssignedTaskEntries({
			tasks: rows,
			userId: actingUserId,
			groupRelativeToUserId: userId === "all" ? undefined : userId,
			now,
			timeZone,
		});
	const remindedKeys = new Map(reminder?.items.map(({ taskId, logicalKey }) => [taskId, logicalKey]));
	const recapPeriod = reminder?.kind === TASK_RECAP_KIND ? reminder.periodKey : null;
	const remindedEntries = reminder
		? getEntries(
				tasks.filter((task) => {
					const key = remindedKeys.get(task.id);
					if (!key) return false;
					if (recapPeriod) {
						return (
							(task.assignedToId === null || task.assignedToId === actingUserId) &&
							isUntimedRecapTask(task) &&
							getRecapTaskLogicalKey(recapPeriod, task, now, timeZone) === key
						);
					}
					const cycleStart = task.isRecurring
						? getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone).periodStart
						: null;
					return getTaskReminderLogicalKey(task, cycleStart) === key;
				}),
			).filter((entry) => entry.state === "available" && (!recapPeriod || entry.pendingCompleters.length === 0))
		: null;
	const shownInReminder = new Set(remindedEntries?.map((entry) => entry.id));
	return {
		entries: getEntries(filtered).filter((entry) => !shownInReminder.has(entry.id)),
		remindedEntries,
		isRecap: Boolean(recapPeriod),
		refreshAt: getTaskTimingRefreshAt(filtered, now),
		hiddenOwnTasks: tasks
			.filter(
				(task) =>
					task.assignedToId === actingUserId &&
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
