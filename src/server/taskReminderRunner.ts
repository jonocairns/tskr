import "server-only";

import { getServerT } from "@/lib/i18nServer";
import { prisma } from "@/lib/prisma";
import type { PushSender } from "@/lib/push";
import { getTaskReminderLogicalKey, getTaskReminderTiming, MINUTE_MS, TASK_REMINDER_KIND } from "@/lib/taskReminders";
import { buildRemindedTasksHref } from "@/lib/tasks/href";
import { hasAssignedTaskCapacity, lockAssignedTask } from "@/server/assignedTaskState";
import {
	claimScheduledPush,
	finalizeAbandonedScheduledPushes,
	getScheduledPushSelection,
	type ScheduledPushItem,
	sendClaimedScheduledPush,
} from "@/server/scheduledPush";
import { runTaskRecapTick } from "@/server/taskRecapRunner";
import { getReminderRecipient } from "@/server/taskReminderSettings";
import { materializeHouseholdTaskOccurrences } from "@/server/taskSchedules";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Database = Pick<typeof prisma, "$transaction" | "household" | "scheduledPushDelivery">;
type Slot = { membershipId: string; scheduledAt: Date };
type DueReminder = ScheduledPushItem & Slot & { label: string };

const unarchivedTaskWhere = { archivedAt: null, skippedAt: null, preset: { archivedAt: null } } as const;
const activeTaskWhere = { ...unarchivedTaskWhere, status: "ACTIVE" } as const;

const getDueReminders = async (tx: TransactionClient, householdId: string, now: Date, slot?: Slot) => {
	const household = await tx.household.findUnique({
		where: { id: householdId },
		select: { timeZone: true, members: { select: { id: true, userId: true } } },
	});
	if (!household) return [];
	const { timeZone, members } = household;
	const tasks = await tx.assignedTask.findMany({
		where: {
			householdId,
			...activeTaskWhere,
			assignedAt: { lte: now },
			AND: [
				{ OR: [{ availableAt: null }, { availableAt: { lte: now } }] },
				{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
				{ OR: [{ dueAt: null }, { dueAt: { gt: now } }] },
				{ OR: [{ cadenceEndsAt: null }, { cadenceEndsAt: { gt: now } }] },
				{
					OR: [
						{ reminder: { mode: { not: "OFF" } } },
						{ reminder: null, occurrenceSchedule: { source: { reminder: { mode: "DEADLINE" } } } },
					],
				},
			],
		},
		include: {
			reminder: true,
			preset: { select: { label: true } },
			occurrenceSchedule: {
				select: { source: { select: { archivedAt: true, reminder: true } } },
			},
		},
		orderBy: { id: "asc" },
	});
	const due: DueReminder[] = [];
	for (const task of tasks) {
		const source = task.occurrenceSchedule?.source;
		if (source?.archivedAt) continue;
		const rule = task.reminder ?? (source?.reminder?.mode === "DEADLINE" ? source.reminder : null);
		if (!rule) continue;
		const timing = getTaskReminderTiming(rule, task, now, timeZone);
		if (!timing?.inWindow || timing.at > now || timing.expiresAt <= now) continue;
		const scheduledAt = new Date(Math.floor(timing.at.getTime() / MINUTE_MS) * MINUTE_MS);
		const member = getReminderRecipient(members, task.assignedToId, rule.openRecipientMemberId);
		if (!member || (slot && (member.id !== slot.membershipId || +scheduledAt !== +slot.scheduledAt))) continue;
		if (slot && !(await hasAssignedTaskCapacity({ tx, task, householdId, at: now, timeZone }))) continue;

		due.push({
			logicalKey: getTaskReminderLogicalKey(task, timing.cycleStart),
			taskId: task.id,
			expiresAt: timing.expiresAt,
			membershipId: member.id,
			scheduledAt,
			label: task.preset.label,
		});
	}
	return due;
};

const runHouseholdReminders = async (db: Database, householdId: string, clock: () => Date, sender?: PushSender) => {
	const slots = await db.$transaction(async (tx) => {
		await lockAssignedTask(tx, "", householdId);
		const now = clock();
		await materializeHouseholdTaskOccurrences(tx, { householdId, at: now });
		const current = await getDueReminders(tx, householdId, now);
		const retries = await tx.scheduledPushDelivery.findMany({
			where: { kind: TASK_REMINDER_KIND, status: "RETRY", retryAt: { lte: now }, membership: { householdId } },
			select: { membershipId: true, scheduledAt: true },
		});
		return new Map([...current, ...retries].map((slot) => [`${slot.membershipId}:${+slot.scheduledAt}`, slot]));
	});

	for (const slot of slots.values()) {
		const delivery = await db.$transaction(async (tx) => {
			await lockAssignedTask(tx, "", householdId);
			const now = clock();
			// Refresh after the write lock and before claiming, including for confirmed retries.
			const items = await getDueReminders(tx, householdId, now, slot);
			const claim = await claimScheduledPush(tx, {
				slot: { householdId, membershipId: slot.membershipId, scheduledAt: slot.scheduledAt, kind: TASK_REMINDER_KIND },
				items,
				now,
				isEnabled: (preferences) => preferences.taskReminders,
			});
			if (!claim) return null;
			const t = await getServerT(claim.language);
			return {
				claim,
				payload: {
					title: claim.items.length === 1 ? t("Task reminder") : t("Task reminders"),
					body:
						claim.items.length === 1
							? claim.items[0].label.slice(0, 160)
							: t("{{count}} tasks are still to do.", { count: claim.items.length }),
					url: buildRemindedTasksHref(
						householdId,
						claim.userId,
						claim.deliveryId,
						getScheduledPushSelection(claim.originalTaskIds, claim.items),
					),
				},
			};
		});
		if (delivery) await sendClaimedScheduledPush(db, delivery.claim, delivery.payload, clock, sender);
	}
};

export const runTaskReminderTick = async ({
	db = prisma,
	clock = () => new Date(),
	sender,
}: {
	db?: Database;
	clock?: () => Date;
	sender?: PushSender;
} = {}) => {
	await finalizeAbandonedScheduledPushes(db, clock());
	const households = await db.household.findMany({
		where: {
			OR: [
				{ assignedTasks: { some: { ...activeTaskWhere, reminder: { mode: { not: "OFF" } } } } },
				// Approval can complete the pre-conversion one-off while its calendar series stays live.
				{
					assignedTasks: {
						some: { ...unarchivedTaskWhere, schedule: { isNot: null }, reminder: { mode: "DEADLINE" } },
					},
				},
				{ members: { some: { scheduledPushDeliveries: { some: { kind: TASK_REMINDER_KIND, status: "RETRY" } } } } },
			],
		},
		select: { id: true },
		orderBy: { id: "asc" },
	});
	for (const { id } of households) {
		await runHouseholdReminders(db, id, clock, sender);
	}
};

const tickIntervalMs = 15_000;
let started = false;

export const startTaskReminderWorker = () => {
	if (started) return;
	started = true;
	const tick = async () => {
		const jobs = [
			["reminder", runTaskReminderTick],
			["recap", runTaskRecapTick],
		] as const;
		for (const [name, run] of jobs) {
			try {
				await run();
			} catch (error) {
				console.error(`[scheduled-push] ${name} tick failed`, error);
			}
		}
		setTimeout(tick, tickIntervalMs).unref();
	};
	void tick();
};
