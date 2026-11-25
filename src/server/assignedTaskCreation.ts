import "server-only";

import { TRPCError } from "@trpc/server";
import { DEFAULT_CADENCE_INTERVAL_MINUTES } from "@/lib/assignedTasksCadence";
import { DEFAULT_DURATION_BUCKET } from "@/lib/points";
import { presetLabelSchema } from "@/lib/presetInput";
import { getReusablePresetWhere } from "@/lib/presetVisibility";
import type { prisma } from "@/lib/prisma";
import { lockAssignedTask } from "@/server/assignedTaskState";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export const assertHouseholdAssignee = async (
	tx: TransactionClient,
	householdId: string,
	assigneeId?: string | null,
) => {
	if (assigneeId == null) return;
	const member = await tx.householdMember.findUnique({
		where: { householdId_userId: { householdId, userId: assigneeId } },
		select: { id: true },
	});
	if (!member) {
		throw new TRPCError({ code: "BAD_REQUEST", message: "Assignee not found in household" });
	}
};

export const requireSharedTaskPreset = async (tx: TransactionClient, householdId: string, presetId: string) => {
	const preset = await tx.presetTask.findFirst({
		where: { id: presetId, ...getReusablePresetWhere(householdId) },
		select: { id: true, isShared: true },
	});
	if (!preset) throw new TRPCError({ code: "BAD_REQUEST", message: "Task not found" });
	if (!preset.isShared) {
		throw new TRPCError({ code: "BAD_REQUEST", message: "Only shared tasks can be added to the list" });
	}
	return preset;
};

const oneOffTask = {
	cadenceTarget: 1,
	cadenceIntervalMinutes: DEFAULT_CADENCE_INTERVAL_MINUTES,
	isRecurring: false,
	status: "ACTIVE",
} as const;

// Caller owns the transaction and authorizes the actor for the destination (null assignee means Open).
// Call before any reads in the transaction, or acquire the assignment lock before those reads.
export const createOneOffFromSharedPreset = async (
	tx: TransactionClient,
	{
		householdId,
		presetId,
		assignedById,
		assigneeId,
	}: { householdId: string; presetId: string; assignedById: string | null; assigneeId: string | null },
) => {
	await lockAssignedTask(tx, "", householdId);
	await assertHouseholdAssignee(tx, householdId, assigneeId);
	await requireSharedTaskPreset(tx, householdId, presetId);
	return tx.assignedTask.create({
		data: { ...oneOffTask, householdId, presetId, assignedById, assignedToId: assigneeId },
	});
};

// The authenticated actor owns the new backing item and the task. This path grants no sharing or approval override.
export const createPersonalOneOff = async (
	tx: TransactionClient,
	{ householdId, userId, label }: { householdId: string; userId: string; label: string },
) => {
	await lockAssignedTask(tx, "", householdId);
	const member = await tx.householdMember.findUnique({
		where: { householdId_userId: { householdId, userId } },
		select: { id: true },
	});
	if (!member) throw new TRPCError({ code: "FORBIDDEN", message: "Household membership not found" });
	const name = presetLabelSchema.safeParse(label);
	if (!name.success) throw new TRPCError({ code: "BAD_REQUEST", message: name.error.issues[0]?.message });
	const preset = await tx.presetTask.create({
		data: {
			householdId,
			createdById: userId,
			label: name.data,
			bucket: DEFAULT_DURATION_BUCKET,
			isShared: false,
			showInQuickLog: false,
		},
		select: { id: true },
	});
	return tx.assignedTask.create({
		data: { ...oneOffTask, householdId, presetId: preset.id, assignedById: userId, assignedToId: userId },
	});
};
