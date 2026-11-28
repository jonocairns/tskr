import "server-only";

import type { AssignedTask, TaskScheduleVersion } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { prisma } from "@/lib/prisma";
import { timingError } from "@/server/taskTimingErrors";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export const rotationMemberIdsSchema = z
	.array(z.string().min(1))
	.min(2)
	.refine((ids) => new Set(ids).size === ids.length, "Choose each member once.");

export const occurrenceAssigneeSchema = z.object({ memberId: z.string().min(1).nullable() });

const rotationSchema = z.object({
	memberIds: rotationMemberIdsSchema,
	anchorPosition: z.number().int().nonnegative(),
});

export const readTaskRotation = (version: Pick<TaskScheduleVersion, "rotation">) =>
	rotationSchema.safeParse(version.rotation).data ?? null;

export const readOccurrenceAssigneeOverride = (row: Pick<AssignedTask, "occurrenceAssigneeOverride">) =>
	occurrenceAssigneeSchema.safeParse(row.occurrenceAssigneeOverride).data ?? null;

export const getTaskAssignmentMembers = (db: Pick<TransactionClient, "householdMember">, householdId: string) =>
	db.householdMember.findMany({
		where: { householdId },
		select: { id: true, userId: true, role: true, user: { select: { name: true, email: true } } },
		orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
	});

type Members = Awaited<ReturnType<typeof getTaskAssignmentMembers>>;

export const getApproverAssignmentMembers = async (
	db: Pick<TransactionClient, "householdMember">,
	householdId: string,
	userId: string,
) => {
	const members = await getTaskAssignmentMembers(db, householdId);
	if (!members.some((member) => member.userId === userId && member.role !== "DOER")) {
		throw new TRPCError({ code: "FORBIDDEN", message: "Only approvers can change scheduled assignments." });
	}
	return members;
};

export const assertTaskAssignmentMembers = (members: Members, ids: string[]) => {
	if (ids.some((id) => !members.some((member) => member.id === id))) {
		throw timingError("TASK_TIMING_MEMBERS", "Choose current household members.");
	}
};

// Keep each log's prior assignee when an actionable occurrence reopens and its live assignee changes.
export const updateTaskOccurrenceAssignee = async (
	tx: TransactionClient,
	row: Pick<AssignedTask, "id" | "assignedToId">,
	assignedToId: string | null,
) => {
	const logs = await tx.pointLog.findMany({
		where: { assignedTaskId: row.id, occurrenceAssigneeSnapshot: null },
		select: { id: true },
	});
	if (logs.length) {
		await tx.taskOccurrenceAssigneeSnapshot.createMany({
			data: logs.map(({ id }) => ({ logId: id, assignedToId: row.assignedToId })),
		});
	}
	return tx.assignedTask.update({ where: { id: row.id }, data: { assignedToId } });
};

export const resolveTaskOccurrenceAssignee = ({
	position,
	version,
	override,
	members,
	defaultAssigneeId,
}: {
	position: number;
	version: Pick<TaskScheduleVersion, "rotation">;
	override: z.infer<typeof occurrenceAssigneeSchema> | null;
	members: Members;
	defaultAssigneeId: string | null;
}) => {
	const userIdFor = (id: string) => members.find((member) => member.id === id)?.userId;
	if (override) {
		if (override.memberId === null) return null;
		const overriddenUserId = userIdFor(override.memberId);
		if (overriddenUserId) return overriddenUserId;
	}
	const rotation = readTaskRotation(version);
	if (!rotation) {
		return members.some((member) => member.userId === defaultAssigneeId) ? defaultAssigneeId : null;
	}
	const { memberIds, anchorPosition } = rotation;
	const start = (position - anchorPosition) % memberIds.length;
	// Skipping a departed member changes this turn's recipient without changing any canonical slot.
	for (let offset = 0; offset < memberIds.length; offset++) {
		const userId = userIdFor(memberIds[(start + offset) % memberIds.length]);
		if (userId) return userId;
	}
	return null;
};
