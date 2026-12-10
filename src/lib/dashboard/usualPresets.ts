import { LogStatus } from "@prisma/client";

import { getVisiblePresetWhere } from "@/lib/presetVisibility";
import { prisma } from "@/lib/prisma";

export const USUAL_PRESET_WINDOW_DAYS = 30;
export const USUAL_PRESET_LIMIT = 4;

type UsualPresetGroup = {
	presetId: string | null;
	_count: { _all: number };
	_max: { createdAt: Date | null };
};

// Most logged first; the most recently logged breaks a tie.
export const rankUsualPresetIds = (groups: UsualPresetGroup[], limit = USUAL_PRESET_LIMIT) =>
	groups
		.flatMap((group) =>
			group.presetId
				? [{ id: group.presetId, count: group._count._all, lastAt: group._max.createdAt?.getTime() ?? 0 }]
				: [],
		)
		.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt || a.id.localeCompare(b.id))
		.slice(0, limit)
		.map((entry) => entry.id);

// The viewer's own non-reverted Quick log items over the last 30 days, limited to items they can still see.
export const getUsualPresetIds = async (userId: string, householdId: string, now = new Date()) => {
	const since = new Date(now.getTime() - USUAL_PRESET_WINDOW_DAYS * 24 * 60 * 60 * 1000);
	const groups = await prisma.pointLog.groupBy({
		by: ["presetId"],
		where: {
			householdId,
			userId,
			kind: "PRESET",
			revertedAt: null,
			status: { in: [LogStatus.PENDING, LogStatus.APPROVED] },
			createdAt: { gte: since },
			presetId: { not: null },
			preset: { is: getVisiblePresetWhere(householdId, userId) },
		},
		_count: { _all: true },
		_max: { createdAt: true },
	});
	return rankUsualPresetIds(groups);
};
