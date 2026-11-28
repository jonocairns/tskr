import "server-only";

import type { AssignedTask, Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getTaskPerformedAt } from "@/lib/taskPerformedAt";
import { advanceTaskScheduleLocal } from "@/lib/taskSchedule";
import { resolveTaskLocal, type TaskScheduleInterval, taskScheduleIntervalSchema, toTaskLocal } from "@/lib/taskTiming";
import { lockAssignedTask } from "@/server/assignedTaskState";
import { timingError } from "@/server/taskTimingErrors";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type RepeatTask = Pick<
	AssignedTask,
	| "id"
	| "householdId"
	| "presetId"
	| "assignedAt"
	| "assignedById"
	| "assignedToId"
	| "archivedAt"
	| "cadenceIntervalMinutes"
	| "repeatAfterCompletion"
>;

const qualifyingCompletion = {
	revertedAt: null,
	status: { in: ["PENDING", "APPROVED"] },
} satisfies Prisma.PointLogWhereInput;

const repeatUpgradeContextSchema = z.object({ timeZone: z.string(), interval: taskScheduleIntervalSchema });

export const canConfigureCompletionRepeat = (task: AssignedTask & { schedule: object | null; logs: unknown[] }) =>
	task.status === "ACTIVE" &&
	!task.isRecurring &&
	!task.occurrenceScheduleId &&
	!task.schedule &&
	!task.cadenceEndsAt &&
	!task.skippedAt &&
	task.logs.length === 0;

export const completionRepeatConfigInclude = {
	logs: { where: qualifyingCompletion, select: { id: true }, take: 1 },
} as const;

export const saveCompletionRepeat = ({
	householdId,
	id,
	interval,
}: {
	householdId: string;
	id: string;
	interval: TaskScheduleInterval | null;
}) =>
	prisma.$transaction(async (tx) => {
		await lockAssignedTask(tx, id, householdId);
		const task = await tx.assignedTask.findFirst({
			where: { id, householdId, archivedAt: null, preset: { archivedAt: null } },
			include: { ...completionRepeatConfigInclude, schedule: { select: { id: true } } },
		});
		if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
		if (!canConfigureCompletionRepeat(task)) {
			throw timingError("TASK_TIMING_UNAVAILABLE", "The repeat setting cannot be changed for this task.");
		}
		await tx.assignedTask.update({
			where: { id },
			data: { repeatAfterCompletion: interval !== null, cadenceIntervalMinutes: interval ?? undefined },
		});
		if (interval !== null && interval !== task.cadenceIntervalMinutes) {
			await tx.assignedTask.updateMany({
				where: { completionRepeatFromId: id, status: "WAITING_FOR_COMPLETION" },
				data: { cadenceIntervalMinutes: interval },
			});
		}
		return { ok: true };
	});

// Caller owns the write lock. A pending log advances the series immediately. Once any work is
// recorded on a successor, its window and its descendants survive changes to the previous log.
export const reconcileCompletionRepeat = async (tx: TransactionClient, task: RepeatTask) => {
	if (!task.repeatAfterCompletion || task.archivedAt) return;
	const successor = await tx.assignedTask.findUnique({
		where: { completionRepeatFromId: task.id },
		select: { id: true, status: true, archivedAt: true, _count: { select: { logs: true } } },
	});
	if (successor && (successor.archivedAt || successor._count.logs)) return;
	const completion = await tx.pointLog.findFirst({
		where: {
			householdId: task.householdId,
			assignedTaskId: task.id,
			...qualifyingCompletion,
		},
		select: {
			id: true,
			createdAt: true,
			performedAt: true,
			completionRepeatDueAt: true,
			completionRepeatUpgradeContext: true,
			household: { select: { timeZone: true } },
		},
	});
	if (!completion) {
		if (successor && successor.status !== "WAITING_FOR_COMPLETION") {
			await tx.assignedTask.update({ where: { id: successor.id }, data: { status: "WAITING_FOR_COMPLETION" } });
			await tx.assignedTask.update({ where: { id: task.id }, data: { cadenceEndsAt: null } });
		}
		return;
	}
	// Approval keeps the existing successor. Resubmission restores the window saved for that log.
	if (successor && successor.status !== "WAITING_FOR_COMPLETION") return;
	let dueAt = completion.completionRepeatDueAt;
	if (!dueAt) {
		const upgradeContext = repeatUpgradeContextSchema.safeParse(completion.completionRepeatUpgradeContext).data;
		const timeZone = upgradeContext?.timeZone ?? completion.household.timeZone;
		const interval = upgradeContext?.interval ?? task.cadenceIntervalMinutes;
		const localDate = toTaskLocal(getTaskPerformedAt(completion), timeZone).slice(0, 10);
		const nextLocal = advanceTaskScheduleLocal(`${localDate}T00:00`, interval, 1);
		dueAt = resolveTaskLocal(nextLocal, timeZone);
		await tx.pointLog.update({ where: { id: completion.id }, data: { completionRepeatDueAt: dueAt } });
	}
	const timing = { availableAt: dueAt, dueAt };
	if (successor) {
		await tx.assignedTask.update({ where: { id: successor.id }, data: { ...timing, status: "ACTIVE" } });
	} else {
		await tx.assignedTask.create({
			data: {
				...timing,
				householdId: task.householdId,
				presetId: task.presetId,
				assignedAt: task.assignedAt,
				assignedById: task.assignedById,
				assignedToId: task.assignedToId,
				cadenceTarget: 1,
				cadenceIntervalMinutes: task.cadenceIntervalMinutes,
				repeatAfterCompletion: true,
				completionRepeatFromId: task.id,
			},
		});
	}
	await tx.assignedTask.update({ where: { id: task.id }, data: { cadenceEndsAt: dueAt } });
};

export const getCompletionRepeatAncestorIds = async (tx: TransactionClient, id: string) => {
	const rows = await tx.$queryRaw<{ id: string }[]>`
		WITH RECURSIVE ancestors(id, predecessor) AS (
			SELECT id, completionRepeatFromId FROM AssignedTask WHERE id = ${id}
			UNION ALL
			SELECT task.id, task.completionRepeatFromId FROM AssignedTask task JOIN ancestors ON task.id = ancestors.predecessor
		)
		SELECT id FROM ancestors WHERE id != ${id}`;
	return rows.map((row) => row.id);
};

export const archiveCompletionRepeat = async (tx: TransactionClient, id: string, archivedAt: Date) => {
	const rows = await tx.$queryRaw<{ id: string }[]>`
		WITH RECURSIVE connected(id, predecessor) AS (
			SELECT id, completionRepeatFromId FROM AssignedTask WHERE id = ${id}
			UNION
			SELECT task.id, task.completionRepeatFromId FROM AssignedTask task JOIN connected
			ON task.id = connected.predecessor OR task.completionRepeatFromId = connected.id
		)
		SELECT id FROM connected`;
	const taskIds = rows.map((row) => row.id);
	await tx.assignedTask.updateMany({
		where: {
			archivedAt: null,
			// A restored repeat can become a calendar source while its unused successor waits.
			OR: [{ id: { in: taskIds } }, { occurrenceSchedule: { sourceId: { in: taskIds } } }],
		},
		data: { archivedAt },
	});
};
