import "server-only";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
	presetApprovalOverrideSchema,
	presetBucketSchema,
	presetIconKeySchema,
	presetLabelSchema,
} from "@/lib/presetInput";
import { validatePresetReorderPayload } from "@/lib/presetReorderValidation";
import { applyUserPresetOrdering } from "@/lib/presetTaskOrdering";
import { appendPresetOrder, createPresetWithOrdering } from "@/lib/presetTaskOrderManagement";
import { shouldClearTemplateKeyOnPresetUpdate } from "@/lib/presetTemplateKey";
import { getReusablePresetWhere, getVisiblePresetWhere } from "@/lib/presetVisibility";
import { prisma } from "@/lib/prisma";
import { lockAssignedTask } from "@/server/assignedTaskState";
import { approverProcedure, householdProcedure, router } from "@/server/trpc";

const listPresetsSchema = z.object({
	householdId: z.string().min(1),
});

const presetSchema = z.object({
	householdId: z.string().min(1),
	label: presetLabelSchema,
	bucket: presetBucketSchema,
	templateKey: z.string().trim().min(1).max(100).nullish(),
	iconKey: presetIconKeySchema,
	isShared: z.boolean().optional(),
	approvalOverride: presetApprovalOverrideSchema,
});

const updatePresetSchema = z
	.object({
		householdId: z.string().min(1),
		id: z.string(),
		label: presetLabelSchema.optional(),
		bucket: presetBucketSchema.optional(),
		iconKey: presetIconKeySchema,
		isShared: z.boolean().optional(),
		approvalOverride: presetApprovalOverrideSchema,
	})
	.refine(
		(data) =>
			data.label ||
			data.bucket ||
			data.iconKey !== undefined ||
			data.isShared !== undefined ||
			data.approvalOverride !== undefined,
		{
			message: "No updates provided",
		},
	);

const deletePresetSchema = z.object({
	householdId: z.string().min(1),
	id: z.string(),
});

const reorderPresetsSchema = z.object({
	householdId: z.string().min(1),
	orderedPresetIds: z.array(z.string().min(1)).min(1),
});

export const presetsRouter = router({
	list: householdProcedure(listPresetsSchema).query(async ({ ctx }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;

		const [presets, presetOrders] = await Promise.all([
			prisma.presetTask.findMany({
				where: getVisiblePresetWhere(householdId, userId),
				select: {
					id: true,
					householdId: true,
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
		]);

		return { presets: applyUserPresetOrdering(presets, presetOrders) };
	}),

	create: approverProcedure(presetSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;

		const { preset, sortOrder } = await prisma.$transaction((tx) =>
			createPresetWithOrdering(tx, {
				householdId,
				userId,
				label: input.label,
				bucket: input.bucket,
				templateKey: input.templateKey,
				iconKey: input.iconKey,
				isShared: input.isShared,
				approvalOverride: input.approvalOverride,
			}),
		);

		return { preset: { ...preset, sortOrder } };
	}),

	saveToQuickLog: approverProcedure(deletePresetSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;
		const { id } = input;

		return prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, "", householdId);
			const preset = await tx.presetTask.findFirst({
				where: { id, householdId, createdById: userId, archivedAt: null },
				select: { showInQuickLog: true },
			});
			if (!preset) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
			if (!preset.showInQuickLog) {
				await tx.presetTask.update({ where: { id }, data: { showInQuickLog: true } });
				await appendPresetOrder(tx, { householdId, userId, presetId: id });
			}
			return { ok: true };
		});
	}),

	usage: approverProcedure(deletePresetSchema).query(async ({ ctx, input }) => {
		const tasks = await prisma.assignedTask.findMany({
			where: {
				householdId: ctx.household.id,
				presetId: input.id,
				status: "ACTIVE",
				archivedAt: null,
				NOT: { completionRepeatNext: { is: { status: { not: "WAITING_FOR_COMPLETION" } } } },
				preset: getVisiblePresetWhere(ctx.household.id, ctx.session.user.id),
			},
			select: {
				id: true,
				preset: { select: { label: true } },
				assignedTo: { select: { name: true, email: true } },
			},
			orderBy: [{ assignedAt: "asc" }, { id: "asc" }],
		});
		return { tasks };
	}),

	update: approverProcedure(updatePresetSchema).mutation(async ({ ctx, input }) => {
		const { id, ...updates } = input;
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;

		return prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, "", householdId);
			const preset = await tx.presetTask.findFirst({
				where: { id, ...getVisiblePresetWhere(householdId, userId) },
				select: {
					id: true,
					createdById: true,
					isShared: true,
					label: true,
					bucket: true,
					templateKey: true,
					iconKey: true,
				},
			});

			if (!preset) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Quick log task not found" });
			}

			const isOwner = preset.createdById === userId;

			if (updates.isShared !== undefined && updates.isShared !== preset.isShared && !isOwner) {
				throw new TRPCError({ code: "FORBIDDEN", message: "Only the owner can change sharing" });
			}
			if (updates.isShared === false && preset.isShared) {
				const activeTask = await tx.assignedTask.findFirst({
					where: { householdId, presetId: id, status: "ACTIVE", archivedAt: null },
					select: { id: true },
				});
				if (activeTask) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Cannot make this task personal while it is on the household task list",
					});
				}
			}

			const clearTemplateKey = shouldClearTemplateKeyOnPresetUpdate({
				templateKey: preset.templateKey,
				currentLabel: preset.label,
				currentBucket: preset.bucket,
				nextLabel: updates.label,
				nextBucket: updates.bucket,
			});

			const updated = await tx.presetTask.update({
				where: { id },
				data: {
					label: updates.label,
					bucket: updates.bucket,
					templateKey: clearTemplateKey ? null : undefined,
					iconKey: updates.iconKey === undefined ? undefined : updates.iconKey,
					isShared: isOwner ? updates.isShared : undefined,
					approvalOverride: updates.approvalOverride === undefined ? undefined : updates.approvalOverride,
				},
				select: {
					id: true,
					householdId: true,
					label: true,
					bucket: true,
					templateKey: true,
					iconKey: true,
					isShared: true,
					createdById: true,
					approvalOverride: true,
					createdAt: true,
				},
			});

			const presetOrder = await tx.presetTaskOrder.findUnique({
				where: {
					householdId_userId_presetId: {
						householdId,
						userId,
						presetId: updated.id,
					},
				},
				select: { sortOrder: true },
			});

			return { preset: { ...updated, sortOrder: presetOrder?.sortOrder ?? 0 } };
		});
	}),

	delete: approverProcedure(deletePresetSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;

		return prisma.$transaction(async (tx) => {
			// A no-match update still acquires SQLite's write lock before any reads.
			await lockAssignedTask(tx, "", householdId);
			const preset = await tx.presetTask.findFirst({
				where: { id: input.id, createdById: userId, ...getReusablePresetWhere(householdId) },
				select: { id: true },
			});
			if (!preset) throw new TRPCError({ code: "NOT_FOUND", message: "Quick log task not found" });
			const archivedAt = new Date();
			await tx.presetTask.update({ where: { id: preset.id }, data: { archivedAt } });
			// Any status: reverting an approved one-off must not resurface an archived item's task.
			await tx.assignedTask.updateMany({
				where: { householdId, presetId: preset.id, archivedAt: null },
				data: { archivedAt },
			});
			await tx.presetTaskOrder.deleteMany({ where: { presetId: preset.id } });
			return { ok: true };
		});
	}),

	reorder: approverProcedure(reorderPresetsSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;

		return prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, "", householdId);
			const visiblePresets = await tx.presetTask.findMany({
				where: getVisiblePresetWhere(householdId, userId),
				select: { id: true },
			});
			const visiblePresetIds = visiblePresets.map((preset) => preset.id);

			const validation = validatePresetReorderPayload({ orderedPresetIds: input.orderedPresetIds, visiblePresetIds });
			if (!validation.ok) {
				throw new TRPCError({ code: validation.code, message: validation.message });
			}
			const { uniquePresetIds } = validation;

			await tx.presetTaskOrder.deleteMany({
				where: {
					householdId,
					userId,
					presetId: {
						in: visiblePresetIds,
					},
				},
			});

			await tx.presetTaskOrder.createMany({
				data: uniquePresetIds.map((presetId, index) => ({
					householdId,
					userId,
					presetId,
					sortOrder: index,
				})),
			});
			return { ok: true };
		});
	}),
});
