import "server-only";

import type { AssignedTask, PresetTask } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getServerT } from "@/lib/i18nServer";
import { DURATION_KEYS, type DurationKey, getBucketPoints } from "@/lib/points";
import type { prisma } from "@/lib/prisma";
import { broadcastPush, isPushConfigured } from "@/lib/push";
import { getAssignedTaskStatus } from "@/server/assignedTaskState";
import { reconcileCompletionRepeat } from "@/server/completionRepeats";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type CompletionPreset = Pick<PresetTask, "id" | "label" | "bucket" | "approvalOverride">;

export const taskCompletionTargetSchema = z.object({
	id: z.string(),
	assigneeId: z.string().nullable(),
	displayAt: z.date().nullable(),
});

type CompletionTarget = z.infer<typeof taskCompletionTargetSchema> & { occurrenceDate?: string | null };

export const getTaskCompletionTarget = (
	task: Pick<AssignedTask, "id" | "assignedToId" | "intendedAt" | "dueAt" | "availableAt">,
) => ({ id: task.id, assigneeId: task.assignedToId, displayAt: task.intendedAt ?? task.dueAt ?? task.availableAt });

export const assertTaskCompletionTarget = (expected: CompletionTarget, actual: CompletionTarget | null) => {
	if (
		!actual ||
		actual.id !== expected.id ||
		actual.assigneeId !== expected.assigneeId ||
		actual.displayAt?.getTime() !== expected.displayAt?.getTime() ||
		actual.occurrenceDate !== expected.occurrenceDate
	) {
		throw new TRPCError({ code: "CONFLICT", cause: { appErrorCode: "TASK_OCCURRENCE_CHANGED" } });
	}
};

export const getCompletionTime = (performedAt?: Date) => {
	const submittedAt = new Date();
	if (performedAt && performedAt >= submittedAt) {
		throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a time in the past." });
	}
	return { submittedAt, performedAt, at: performedAt ?? submittedAt };
};

export const findTaskCompletionCandidates = (
	tx: TransactionClient,
	{
		householdId,
		presetId,
		at,
		occurrenceScheduleId,
		taskIds,
	}: {
		householdId: string;
		presetId: string;
		at: Date;
		occurrenceScheduleId?: string;
		taskIds?: string[];
	},
) =>
	tx.assignedTask.findMany({
		where: {
			id: taskIds ? { in: taskIds } : undefined,
			householdId,
			presetId,
			occurrenceScheduleId,
			status: "ACTIVE",
			archivedAt: null,
			skippedAt: null,
			assignedAt: { lte: at },
			AND: [
				{ OR: [{ availableAt: null }, { availableAt: { lte: at } }] },
				{ OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] },
				{ OR: [{ cadenceEndsAt: null }, { cadenceEndsAt: { gt: at } }] },
			],
		},
		include: {
			assignedTo: { select: { name: true, email: true } },
			household: { select: { timeZone: true } },
		},
		orderBy: [{ assignedAt: "asc" }, { id: "asc" }],
	});

export const writePresetCompletion = async (
	tx: TransactionClient,
	{
		householdId,
		userId,
		preset,
		task,
		submittedAt,
		performedAt,
		description,
	}: {
		householdId: string;
		userId: string;
		preset: CompletionPreset;
		task: AssignedTask | null;
		submittedAt: Date;
		performedAt?: Date;
		description?: string;
	},
) => {
	const membership = await tx.householdMember.findUnique({
		where: { householdId_userId: { householdId, userId } },
		select: { requiresApprovalDefault: true },
	});
	if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "Household membership not found" });
	const bucket = DURATION_KEYS.includes(preset.bucket as DurationKey) ? (preset.bucket as DurationKey) : "QUICK";
	const override = preset.approvalOverride;
	const requiresApproval = override === "REQUIRE" || (override !== "SKIP" && membership.requiresApprovalDefault);
	const status = requiresApproval ? "PENDING" : "APPROVED";
	const entry = await tx.pointLog.create({
		data: {
			householdId,
			userId,
			kind: "PRESET",
			duration: bucket,
			points: getBucketPoints(bucket),
			description: description?.trim() || preset.label,
			presetId: preset.id,
			status,
			assignedTaskId: task?.id ?? null,
			createdAt: submittedAt,
			performedAt,
		},
	});
	if (task && !task.isRecurring && status === "APPROVED") {
		await tx.assignedTask.update({
			where: { id: task.id },
			data: { status: await getAssignedTaskStatus(tx, task, householdId) },
		});
	}
	if (task) await reconcileCompletionRepeat(tx, task);
	return entry;
};

export const notifyTaskCompleted = async ({
	householdId,
	user,
	entry,
	task,
}: {
	householdId: string;
	user: { id: string; name?: string | null; email?: string | null; language?: string | null };
	entry: { status: string };
	task: {
		assignedToId: string | null;
		assignedTo: { name: string | null; email: string | null } | null;
		preset: { label: string };
	};
}) => {
	const userId = user.id;
	if (isPushConfigured()) {
		try {
			const t = await getServerT(user.language ?? undefined);
			const actor = user.name ?? user.email ?? t("Someone");
			const params = { actor, task: task.preset.label, assignee: task.assignedTo?.name ?? task.assignedTo?.email };
			const body =
				task.assignedToId !== userId && params.assignee
					? entry.status === "PENDING"
						? t("{{actor}} completed {{assignee}}'s {{task}}, awaiting approval", params)
						: t("{{actor}} completed {{assignee}}'s {{task}}", params)
					: entry.status === "PENDING"
						? t("{{actor}} completed {{task}}, awaiting approval", params)
						: t("{{actor}} completed {{task}}", params);
			await broadcastPush(
				{ title: t("Task completed"), body, url: "/", icon: "/icon-192.png", badge: "/icon-192.png" },
				{ householdId, excludeUserId: userId, householdActivity: true },
			);
		} catch (error) {
			console.error("[push] notify failed", error);
		}
	}
};
