import "server-only";

import { applyUserPresetOrdering } from "@/lib/presetTaskOrdering";
import { getVisiblePresetWhere } from "@/lib/presetVisibility";
import type { prisma } from "@/lib/prisma";

type CreatePresetWithOrderingInput = {
	householdId: string;
	userId: string;
	label: string;
	bucket: string;
	templateKey?: string | null;
	iconKey?: string | null;
	isShared?: boolean;
	approvalOverride?: "REQUIRE" | "SKIP" | null;
};

type PresetOrderTransaction = Pick<typeof prisma, "presetTask" | "presetTaskOrder">;

export const appendPresetOrder = async (
	tx: PresetOrderTransaction,
	{ householdId, userId, presetId }: { householdId: string; userId: string; presetId: string },
) => {
	const visiblePresets = await tx.presetTask.findMany({
		where: { ...getVisiblePresetWhere(householdId, userId), id: { not: presetId } },
		select: {
			id: true,
			createdAt: true,
		},
	});
	const visiblePresetIds = visiblePresets.map((preset) => preset.id);
	const existingOrders = visiblePresetIds.length
		? await tx.presetTaskOrder.findMany({
				where: {
					householdId,
					userId,
					presetId: { in: visiblePresetIds },
				},
				select: {
					presetId: true,
					sortOrder: true,
				},
			})
		: [];
	const hasMissingVisibleOrderRows = existingOrders.length < visiblePresets.length;
	const orderedVisiblePresets = applyUserPresetOrdering(visiblePresets, existingOrders);

	if (hasMissingVisibleOrderRows) {
		await Promise.all(
			orderedVisiblePresets.map((preset, index) =>
				tx.presetTaskOrder.upsert({
					where: {
						householdId_userId_presetId: {
							householdId,
							userId,
							presetId: preset.id,
						},
					},
					update: { sortOrder: index },
					create: {
						householdId,
						userId,
						presetId: preset.id,
						sortOrder: index,
					},
				}),
			),
		);
	}

	const nextSortOrder = hasMissingVisibleOrderRows
		? orderedVisiblePresets.length
		: existingOrders.reduce((maxSortOrder, entry) => Math.max(maxSortOrder, entry.sortOrder), -1) + 1;

	await tx.presetTaskOrder.upsert({
		where: { householdId_userId_presetId: { householdId, userId, presetId } },
		update: { sortOrder: nextSortOrder },
		create: { householdId, userId, presetId, sortOrder: nextSortOrder },
	});
	return nextSortOrder;
};

export const createPresetWithOrdering = async (tx: PresetOrderTransaction, input: CreatePresetWithOrderingInput) => {
	const createdPreset = await tx.presetTask.create({
		data: {
			householdId: input.householdId,
			createdById: input.userId,
			label: input.label,
			bucket: input.bucket,
			templateKey: input.templateKey ?? null,
			iconKey: input.iconKey ?? null,
			isShared: input.isShared ?? true,
			approvalOverride: input.approvalOverride ?? null,
		},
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
	});

	const sortOrder = await appendPresetOrder(tx, {
		householdId: input.householdId,
		userId: input.userId,
		presetId: createdPreset.id,
	});
	return { preset: createdPreset, sortOrder };
};
