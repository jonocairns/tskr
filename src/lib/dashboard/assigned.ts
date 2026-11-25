import type { AssignedTaskEntry } from "@/components/AssignedTaskTable";
import {
	getAssignedTaskEligibility,
	getAssignedTaskPeriodBounds,
	type TaskEligibilityConfig,
} from "@/lib/assignedTasks";
import { DURATION_KEYS, type DurationKey, getBucketPoints } from "@/lib/points";
import { canEditOwnTaskTiming, getTaskUrgency } from "@/lib/taskTiming";

type AssignedTaskRecord = TaskEligibilityConfig & {
	id: string;
	assignedAt: Date;
	status: string;
	assignedById?: string | null;
	intendedAt?: Date | null;
	dueAt?: Date | null;
	occurrenceScheduleId?: string | null;
	schedule?: { id: string } | null;
	assignedTo: { id: string; name: string | null; email: string | null } | null;
	preset: { id: string; label: string; bucket: string; showInQuickLog?: boolean; createdById?: string } | null;
	logs: Array<{ createdAt: Date; status: string; user: { id: string; name: string | null; email: string | null } }>;
};

const isDurationKey = (bucket: string): bucket is DurationKey => DURATION_KEYS.includes(bucket as DurationKey);

type BuildAssignedTaskEntriesInput = {
	tasks: AssignedTaskRecord[];
	userId: string;
	groupRelativeToUserId?: string;
	now?: Date;
	timeZone: string;
};

export const buildAssignedTaskEntries = ({
	tasks,
	userId,
	groupRelativeToUserId,
	now = new Date(),
	timeZone,
}: BuildAssignedTaskEntriesInput) => {
	const groupUserId = groupRelativeToUserId ?? userId;
	return [...tasks]
		.sort((a, b) => getTaskUrgency(a) - getTaskUrgency(b))
		.flatMap((task) => {
			if (task.status !== "ACTIVE" || !task.preset) {
				return [];
			}

			const bucket = isDurationKey(task.preset.bucket) ? task.preset.bucket : "QUICK";
			const state = getAssignedTaskEligibility({
				task,
				logs: task.logs,
				now,
				timeZone,
			});

			if (!state.inWindow) return [];

			const period = getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone);
			const pendingUsers = new Map(
				task.logs
					.filter(
						(log) =>
							log.status === "PENDING" &&
							(!task.isRecurring || (log.createdAt >= period.periodStart && log.createdAt < period.periodEnd)),
					)
					.map((log) => [log.user.id, log.user.name ?? log.user.email]),
			);

			if (!state.isActive && pendingUsers.size === 0) {
				return [];
			}

			const progress = Math.min(state.progress, task.cadenceTarget);
			let completedLastCycle = false;
			if (task.isRecurring) {
				const { periodStart } = getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone);
				const previous = getAssignedTaskPeriodBounds(
					new Date(periodStart.getTime() - 1),
					task.cadenceIntervalMinutes,
					timeZone,
				);
				const previousCount = task.logs.filter(
					(log) => log.createdAt >= previous.periodStart && log.createdAt < previous.periodEnd,
				).length;
				completedLastCycle = previousCount >= Math.max(task.cadenceTarget, 1);
			}
			const lastCompletedAt = task.logs.reduce<Date | null>(
				(latest, log) => (log.createdAt <= now && (!latest || log.createdAt > latest) ? log.createdAt : latest),
				null,
			);

			return [
				{
					id: task.id,
					group: !task.assignedTo ? "open" : task.assignedTo.id === groupUserId ? "mine" : "others",
					assignedToOther: Boolean(task.assignedTo) && task.assignedTo?.id !== userId,
					assigneeId: task.assignedTo?.id ?? null,
					assigneeLabel: task.assignedTo?.name ?? task.assignedTo?.email ?? null,
					state: state.isActive ? "available" : "awaitingApproval",
					pendingCompleters: Array.from(pendingUsers.values()),
					presetId: task.preset.id,
					ownsListOnlyItem: task.preset.showInQuickLog === false && task.preset.createdById === userId,
					label: task.preset.label,
					bucket,
					points: getBucketPoints(bucket),
					assignedAt: task.assignedAt.toISOString(),
					cadenceTarget: task.cadenceTarget,
					cadenceIntervalMinutes: task.cadenceIntervalMinutes,
					isRecurring: task.isRecurring,
					progress,
					completedLastCycle,
					lastCompletedAt: lastCompletedAt?.toISOString() ?? null,
					nextResetAt: state.nextResetAt?.toISOString() ?? null,
					intendedAt: task.intendedAt?.toISOString() ?? null,
					dueAt: task.dueAt?.toISOString() ?? null,
					isScheduled: Boolean(task.occurrenceScheduleId),
					canEditOwnTiming: canEditOwnTaskTiming({ ...task, assignedToId: task.assignedTo?.id }, userId),
				},
			] satisfies AssignedTaskEntry[];
		});
};

export const getTaskTimingRefreshAt = (tasks: TaskEligibilityConfig[], now: Date) => {
	let next = Infinity;
	for (const task of tasks) {
		for (const boundary of [task.availableAt, task.expiresAt, task.cadenceEndsAt]) {
			if (boundary && boundary > now) next = Math.min(next, boundary.getTime());
		}
	}
	return Number.isFinite(next) ? new Date(next).toISOString() : null;
};
