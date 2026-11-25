// Current reusable items only; board and history load their task relations independently.
export const getReusablePresetWhere = (householdId: string) => ({
	householdId,
	archivedAt: null,
	showInQuickLog: true,
});

export const getSharedPresetWhere = (householdId: string) => ({
	...getReusablePresetWhere(householdId),
	isShared: true,
});

export const getVisiblePresetWhere = (householdId: string, userId: string) => ({
	...getReusablePresetWhere(householdId),
	OR: [{ isShared: true }, { createdById: userId }],
});
