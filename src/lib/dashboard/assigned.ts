import type { AssignedTaskEntry } from "@/components/AssignedTaskTable";
import { computeAssignedTaskState, getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import { DURATION_KEYS, type DurationKey, getBucketPoints } from "@/lib/points";
import { normalizePresetIconKey } from "@/lib/presetIcons";
import { addDaysInTimeZone, getTimeZoneDayNumber } from "@/lib/timeZones";

type AssignedTaskRecord = {
	id: string;
	assignedAt: Date;
	status: string;
	assignedTo: { id: string; name: string | null; email: string | null } | null;
	cadenceTarget: number;
	cadenceIntervalMinutes: number;
	isRecurring: boolean;
	preset: { id: string; label: string; bucket: string; iconKey?: string | null } | null;
	logs: Array<{ createdAt: Date; status: string; user: { id: string; name: string | null; email: string | null } }>;
};

const MINUTES_IN_DAY = 24 * 60;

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
	return tasks.flatMap((task) => {
		if (task.status !== "ACTIVE" || !task.preset || task.assignedAt > now) {
			return [];
		}

		const bucket = isDurationKey(task.preset.bucket) ? task.preset.bucket : "QUICK";
		const state = computeAssignedTaskState({
			task: {
				cadenceTarget: task.cadenceTarget,
				cadenceIntervalMinutes: task.cadenceIntervalMinutes,
				isRecurring: task.isRecurring,
			},
			logs: task.logs,
			now,
			timeZone,
		});

		const period = getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone);
		const pendingUsers = new Map(
			task.logs
				.filter(
					(log) =>
						log.status === "PENDING" &&
						(!task.isRecurring || (log.createdAt >= period.periodStart && log.createdAt < period.periodEnd)),
				)
				.map((log) => [log.user.id, { name: log.user.name ?? log.user.email, isViewer: log.user.id === userId }]),
		);

		if (!state.isActive && pendingUsers.size === 0) {
			return [];
		}

		const progress = Math.min(state.progress, task.cadenceTarget);
		// Whole-day cycles end at household midnight, so their last day is the day before the reset. Daily
		// tasks are always due today, so they carry no deadline; sub-day legacy cycles keep their reset time.
		const hasDueDay =
			task.isRecurring &&
			state.nextResetAt !== null &&
			task.cadenceIntervalMinutes > MINUTES_IN_DAY &&
			task.cadenceIntervalMinutes % MINUTES_IN_DAY === 0;
		const dueOn = hasDueDay && state.nextResetAt ? addDaysInTimeZone(state.nextResetAt, -1, timeZone) : null;
		const dueToday = dueOn ? getTimeZoneDayNumber(dueOn, timeZone) <= getTimeZoneDayNumber(now, timeZone) : false;
		const showsReset = task.isRecurring && task.cadenceIntervalMinutes % MINUTES_IN_DAY !== 0;

		return [
			{
				id: task.id,
				group: !task.assignedTo ? "open" : task.assignedTo.id === groupUserId ? "mine" : "others",
				assignedToOther: Boolean(task.assignedTo) && task.assignedTo?.id !== userId,
				assigneeLabel: task.assignedTo?.name ?? task.assignedTo?.email ?? null,
				state: state.isActive ? "available" : "awaitingApproval",
				pendingCompleters: Array.from(pendingUsers.values()),
				presetId: task.preset.id,
				label: task.preset.label,
				iconKey: normalizePresetIconKey(task.preset.iconKey),
				bucket,
				points: getBucketPoints(bucket),
				assignedAt: task.assignedAt.toISOString(),
				cadenceTarget: task.cadenceTarget,
				cadenceIntervalMinutes: task.cadenceIntervalMinutes,
				isRecurring: task.isRecurring,
				progress,
				dueOn: dueOn?.toISOString() ?? null,
				dueToday,
				nextResetAt: showsReset ? (state.nextResetAt?.toISOString() ?? null) : null,
			},
		] satisfies AssignedTaskEntry[];
	});
};
