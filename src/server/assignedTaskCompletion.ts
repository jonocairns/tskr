import "server-only";

import { TRPCError } from "@trpc/server";
import { isAssignedTaskInWindow } from "@/lib/assignedTasks";
import type { prisma } from "@/lib/prisma";
import { DEFAULT_TIME_ZONE } from "@/lib/timeZones";
import { ensureAssignedTaskCapacity, hasAssignedTaskCapacity, lockAssignedTask } from "@/server/assignedTaskState";
import { getCompletionRepeatAncestorIds } from "@/server/completionRepeats";
import { findTaskCompletionCandidates, getCompletionTime } from "@/server/presetCompletion";
import { materializeHouseholdTaskOccurrences, refreshTaskOccurrenceAssignee } from "@/server/taskSchedules";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// Call first in the transaction. Both preview and logging can materialize historical rows;
// capacity and the resolved assignee must come from the same locked state.
export const resolveAssignedTaskCompletion = async (
	tx: TransactionClient,
	{ householdId, id, performedAt }: { householdId: string; id: string; performedAt?: Date },
) => {
	await lockAssignedTask(tx, id, householdId);
	const time = getCompletionTime(performedAt);
	const unavailable = performedAt ? { appErrorCode: "TASK_OCCURRENCE_UNAVAILABLE" } : undefined;
	const selected = await tx.assignedTask.findFirst({
		where: { id, householdId, archivedAt: null },
		include: {
			assignedTo: { select: { name: true, email: true } },
			household: { select: { timeZone: true } },
			preset: { select: { id: true, label: true, bucket: true, approvalOverride: true } },
		},
	});
	if (!selected?.preset) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Task not found", cause: unavailable });
	}

	const timeZone = selected.household.timeZone ?? DEFAULT_TIME_ZONE;
	let task = selected;
	// An in-window selected row keeps precedence, even if it is already full.
	if (performedAt && !isAssignedTaskInWindow(selected, performedAt)) {
		const scope = { householdId, presetId: selected.preset.id, at: performedAt };
		let candidates: Awaited<ReturnType<typeof findTaskCompletionCandidates>> = [];
		if (selected.occurrenceScheduleId) {
			await materializeHouseholdTaskOccurrences(tx, { ...scope, assigneeAt: time.submittedAt });
			candidates = await findTaskCompletionCandidates(tx, {
				...scope,
				occurrenceScheduleId: selected.occurrenceScheduleId,
			});
		} else if (selected.completionRepeatFromId && selected.availableAt && performedAt < selected.availableAt) {
			const taskIds = await getCompletionRepeatAncestorIds(tx, id);
			candidates = await findTaskCompletionCandidates(tx, { ...scope, taskIds });
		}
		for (const candidate of candidates) {
			if (!(await hasAssignedTaskCapacity({ tx, task: candidate, householdId, at: performedAt, timeZone }))) continue;
			if (task !== selected) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					cause: { appErrorCode: "AMBIGUOUS_TASK_OCCURRENCE" },
				});
			}
			task = { ...candidate, preset: selected.preset };
		}
	}

	if (task.status !== "ACTIVE") {
		throw new TRPCError({ code: "BAD_REQUEST", message: "Task is not active", cause: unavailable });
	}
	if (task === selected) {
		const capacity = { tx, task, householdId, at: time.at, timeZone };
		if (!performedAt) {
			await ensureAssignedTaskCapacity(capacity);
		} else if (!(await hasAssignedTaskCapacity(capacity))) {
			throw new TRPCError({ code: "BAD_REQUEST", cause: unavailable });
		}
	}
	// Match historical work at the performed instant without changing an expired turn's assignee.
	const assignment = isAssignedTaskInWindow(task, time.submittedAt)
		? await refreshTaskOccurrenceAssignee(tx, task)
		: null;
	return { task: assignment ? { ...task, ...assignment } : task, time };
};
