import "server-only";

import { buildAssignedTaskEntries } from "@/lib/dashboard/assigned";
import { getHouseholdAssignedTasks } from "@/lib/dashboard/queries";
import { getServerT } from "@/lib/i18nServer";
import { prisma } from "@/lib/prisma";
import type { PushSender } from "@/lib/push";
import { taskPerformedAtWhere } from "@/lib/taskPerformedAt";
import {
	getDueTaskRecap,
	getRecapTaskLogicalKey,
	isUntimedRecapTask,
	RECAP_WINDOW_MS,
	TASK_RECAP_KIND,
} from "@/lib/taskRecaps";
import { buildRemindedTasksHref } from "@/lib/tasks/href";
import { getStartOfWeekInTimeZone } from "@/lib/timeZones";
import { lockAssignedTask } from "@/server/assignedTaskState";
import {
	claimScheduledPush,
	getScheduledPushClaimMode,
	getScheduledPushSelection,
	sendClaimedScheduledPush,
} from "@/server/scheduledPush";

type Database = Pick<typeof prisma, "$transaction" | "notificationPreference" | "scheduledPushDelivery">;
type Translate = Awaited<ReturnType<typeof getServerT>>;
type DueRecap = NonNullable<ReturnType<typeof getDueTaskRecap>>;

const getRecapBody = (
	items: { label: string; progress: number; cadenceTarget: number; cadenceIntervalMinutes: number }[],
	weekly: boolean,
	completed: number,
	t: Translate,
) => {
	const details = items.slice(0, 2).map((item) => {
		const task = item.label.slice(0, 48);
		if (!weekly || item.progress === 0) return task;
		const progress = { task, completed: item.progress, target: item.cadenceTarget };
		return item.cadenceIntervalMinutes === 10080
			? t("{{task}} ({{completed}} of {{target}} this week)", progress)
			: t("{{task}} ({{completed}} of {{target}})", progress);
	});
	if (items.length > details.length)
		details.push(t("{{remaining}} more to do", { remaining: items.length - details.length }));
	if (completed > 0) details.push(t("{{completed}} done this week", { completed }));
	return details.join("\n");
};

const claimRecap = (db: Database, membershipId: string, householdId: string, due: DueRecap, clock: () => Date) =>
	db.$transaction(async (tx) => {
		await lockAssignedTask(tx, "", householdId);
		const now = clock();
		const settings = await tx.notificationPreference.findUnique({
			where: { membershipId },
			include: {
				membership: { select: { userId: true, household: { select: { timeZone: true } } } },
			},
		});
		if (!settings) return null;
		const { userId, household } = settings.membership;
		const recap = getDueTaskRecap(settings, now, household.timeZone);
		if (!recap || recap.periodKey !== due.periodKey || +recap.scheduledAt !== +due.scheduledAt) return null;

		// Recaps only use untimed work, so no calendar occurrences need materializing.
		const tasks = (await getHouseholdAssignedTasks(householdId, { now, db: tx })).filter(
			(task) =>
				isUntimedRecapTask(task) &&
				(task.assignedToId === userId || (task.assignedToId === null && settings.recapFollowOpen)),
		);
		const entries = buildAssignedTaskEntries({ tasks, userId, now, timeZone: household.timeZone }).filter(
			(entry) => entry.state === "available" && entry.pendingCompleters.length === 0,
		);
		const weekly = recap.frequency === "WEEKLY";
		if (weekly) entries.sort((a, b) => Number(b.progress > 0) - Number(a.progress > 0));
		const completed =
			weekly && entries.length
				? await tx.pointLog.count({
						where: {
							householdId,
							userId,
							kind: { in: ["PRESET", "TIMED"] },
							status: "APPROVED",
							revertedAt: null,
							...taskPerformedAtWhere({ gte: getStartOfWeekInTimeZone(now, household.timeZone), lte: now }),
						},
					})
				: 0;
		const cadenceEnds = new Map(tasks.map((task) => [task.id, task.cadenceEndsAt?.getTime() ?? Infinity]));
		const claim = await claimScheduledPush(tx, {
			slot: {
				householdId,
				membershipId,
				kind: TASK_RECAP_KIND,
				scheduledAt: recap.scheduledAt,
				periodKey: recap.periodKey,
				scheduleUpdatedAt: settings.recapScheduleUpdatedAt,
			},
			items: entries.map((entry) => ({
				...entry,
				taskId: entry.id,
				logicalKey: getRecapTaskLogicalKey(recap.periodKey, entry, now, household.timeZone),
				expiresAt: new Date(
					Math.min(
						+recap.expiresAt,
						entry.nextResetAt ? Date.parse(entry.nextResetAt) : Infinity,
						cadenceEnds.get(entry.id) ?? Infinity,
					),
				),
			})),
			now: clock(),
			isEnabled: (preferences) => preferences.recapFrequency === recap.frequency,
		});
		return claim ? { claim, weekly, completed } : null;
	});

export const runTaskRecapTick = async ({
	db = prisma,
	clock = () => new Date(),
	sender,
}: {
	db?: Database;
	clock?: () => Date;
	sender?: PushSender;
} = {}) => {
	const now = clock();
	await db.scheduledPushDelivery.updateMany({
		where: { kind: TASK_RECAP_KIND, status: "RETRY", scheduledAt: { lte: new Date(now.getTime() - RECAP_WINDOW_MS) } },
		data: { status: "SKIPPED", retryAt: null },
	});
	const candidates = await db.notificationPreference.findMany({
		where: { recapFrequency: { not: "OFF" }, membership: { user: { pushSubscriptions: { some: {} } } } },
		include: {
			membership: {
				select: { householdId: true, household: { select: { timeZone: true } }, user: { select: { language: true } } },
			},
		},
	});
	for (const candidate of candidates) {
		const { membershipId, membership } = candidate;
		const due = getDueTaskRecap(candidate, now, membership.household.timeZone);
		if (!due) continue;
		const receipt = await db.scheduledPushDelivery.findUnique({
			where: { membershipId_kind_periodKey: { membershipId, kind: TASK_RECAP_KIND, periodKey: due.periodKey } },
			select: { status: true, scheduledAt: true, retryAt: true, devices: { select: { status: true } } },
		});
		if (!getScheduledPushClaimMode(receipt, { ...due, scheduleUpdatedAt: candidate.recapScheduleUpdatedAt }, now)) {
			continue;
		}

		// Finish translation loading before the final locked authorization and eligibility checks.
		const t = await getServerT(membership.user.language);
		const result = await claimRecap(db, membershipId, membership.householdId, due, clock);
		if (!result) continue;
		const { claim, weekly, completed } = result;
		await sendClaimedScheduledPush(
			db,
			claim,
			{
				title: weekly ? t("Weekly task recap") : t("Daily task recap"),
				body: getRecapBody(claim.items, weekly, completed, t),
				url: buildRemindedTasksHref(
					membership.householdId,
					claim.userId,
					claim.deliveryId,
					getScheduledPushSelection(claim.originalTaskIds, claim.items),
				),
			},
			clock,
			sender,
		);
	}
};
