import "server-only";

import type { ScheduledPushDevice, ScheduledPushStatus } from "@prisma/client";
import { defaultNotificationPreferences, isDuringQuietHours } from "@/lib/notificationPreferences";
import type { prisma } from "@/lib/prisma";
import { type PushPayload, type PushSender, pushDeviceSelect, sendSubscriptionPush } from "@/lib/push";

type Database = Pick<typeof prisma, "$transaction" | "scheduledPushDelivery">;
type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

type Slot = {
	householdId: string;
	membershipId: string;
	kind: string;
	scheduledAt: Date;
	periodKey?: string;
	scheduleUpdatedAt?: Date | null;
};
export type ScheduledPushItem = { logicalKey: string; taskId: string; expiresAt: Date };

export const getScheduledPushSelection = (originalTaskIds: string[] | undefined, items: ScheduledPushItem[]) => {
	if (!originalTaskIds) return undefined;
	// One bit per original task (ordered by ID) keeps grouped payloads small.
	const selectedIds = new Set(items.map((item) => item.taskId));
	const selection = Buffer.alloc(Math.ceil(originalTaskIds.length / 8));
	for (const [index, id] of originalTaskIds.entries()) {
		if (selectedIds.has(id)) selection[index >> 3] |= 1 << (index % 8);
	}
	return selection.toString("base64url");
};

const possiblySent = new Set<ScheduledPushStatus>(["SENDING", "SENT", "AMBIGUOUS"]);
const retryDelayMs = 60_000;
const abandonedAfterMs = 120_000;

type DeliveryOutcome = { status: ScheduledPushStatus; devices: { status: ScheduledPushStatus }[] };

const mayHaveSent = (delivery: DeliveryOutcome) =>
	possiblySent.has(delivery.status) || delivery.devices.some(({ status }) => possiblySent.has(status));

export const getScheduledPushClaimMode = (
	existing: (DeliveryOutcome & { scheduledAt: Date; retryAt: Date | null }) | null,
	slot: Pick<Slot, "scheduledAt" | "periodKey" | "scheduleUpdatedAt">,
	now: Date,
) => {
	if (slot.scheduledAt > now) return null;
	if (!existing) return "new";
	if (+existing.scheduledAt === +slot.scheduledAt) {
		return existing.status === "RETRY" && (!existing.retryAt || existing.retryAt <= now) ? "retry" : null;
	}
	// A period receipt can move after an explicit edit if every previous outcome was definite non-delivery.
	return slot.periodKey &&
		slot.scheduleUpdatedAt &&
		slot.scheduleUpdatedAt >= existing.scheduledAt &&
		!mayHaveSent(existing)
		? "reschedule"
		: null;
};

type DeviceState = Pick<ScheduledPushDevice, "status" | "retryAt">;

const getGroupRetryAt = (devices: DeviceState[]) =>
	devices.reduce<Date | null>(
		(earliest, { status, retryAt }) =>
			status === "RETRY" && retryAt && (!earliest || retryAt < earliest) ? retryAt : earliest,
		null,
	);

const getGroupState = (devices: DeviceState[], fallback: "FAILED" | "SKIPPED") => {
	const retryAt = getGroupRetryAt(devices);
	if (retryAt) return { status: "RETRY" as const, retryAt };
	if (devices.some(({ status }) => status === "SENT")) return { status: "SENT" as const, retryAt };
	if (devices.some(({ status }) => status === "AMBIGUOUS")) return { status: "AMBIGUOUS" as const, retryAt };
	return { status: fallback, retryAt };
};

export const finalizeAbandonedScheduledPushes = (db: Database, now: Date) =>
	db.$transaction(async (tx) => {
		const abandoned = await tx.scheduledPushDelivery.updateManyAndReturn({
			where: { status: "SENDING", attemptedAt: { lte: new Date(now.getTime() - abandonedAfterMs) } },
			data: { status: "AMBIGUOUS", retryAt: null },
			select: { id: true },
		});
		for (const { id } of abandoned) {
			await tx.scheduledPushDevice.updateMany({
				where: { deliveryId: id, status: "SENDING" },
				data: { status: "AMBIGUOUS" },
			});
			const devices = await tx.scheduledPushDevice.findMany({ where: { deliveryId: id } });
			const retryAt = getGroupRetryAt(devices);
			if (retryAt) {
				await tx.scheduledPushDelivery.update({ where: { id }, data: { status: "RETRY", retryAt } });
			}
		}
	});

const skipRetryDevices = (tx: TransactionClient, deliveryId: string, retainedSubscriptionIds: string[]) =>
	tx.scheduledPushDevice.updateMany({
		where: { deliveryId, status: "RETRY", subscriptionId: { notIn: retainedSubscriptionIds } },
		data: { status: "SKIPPED", retryAt: null },
	});

export const finalizeExpiredScheduledPushRetries = (db: Database, kind: string, scheduledBefore: Date) =>
	db.$transaction(async (tx) => {
		const expired = await tx.scheduledPushDelivery.updateManyAndReturn({
			where: { kind, status: "RETRY", scheduledAt: { lte: scheduledBefore } },
			data: { status: "SKIPPED", retryAt: null },
			select: { id: true },
		});
		for (const { id } of expired) {
			await skipRetryDevices(tx, id, []);
			const devices = await tx.scheduledPushDevice.findMany({ where: { deliveryId: id } });
			await tx.scheduledPushDelivery.update({ where: { id }, data: getGroupState(devices, "SKIPPED") });
		}
	});

// Call in a lock-first write transaction with the caller's live actionable items for this slot.
// A recap can provide its own kind, opt-in check, window, logical keys and payload.
export const claimScheduledPush = async <Item extends ScheduledPushItem>(
	tx: TransactionClient,
	{
		slot,
		items,
		now,
		isEnabled,
	}: {
		slot: Slot;
		items: Item[];
		now: Date;
		isEnabled: (preferences: typeof defaultNotificationPreferences) => boolean;
	},
) => {
	const { membershipId, householdId, kind, scheduledAt, periodKey } = slot;
	const groupKey = { membershipId, kind, scheduledAt };
	const existing = await tx.scheduledPushDelivery.findUnique({
		where: periodKey
			? { membershipId_kind_periodKey: { membershipId, kind, periodKey } }
			: { membershipId_kind_scheduledAt: groupKey },
		include: { items: true, devices: true },
	});
	const mode = getScheduledPushClaimMode(existing, slot, now);
	if (!mode) return null;
	const retry = mode === "retry" ? existing : null;
	// A time-zone or frequency edit can resolve another calendar period to the same instant.
	if (periodKey && +scheduledAt !== existing?.scheduledAt.getTime()) {
		const sameInstant = await tx.scheduledPushDelivery.findUnique({
			where: { membershipId_kind_scheduledAt: groupKey },
			select: { id: true },
		});
		if (sameInstant) return null;
	}

	const member = await tx.householdMember.findFirst({
		where: { id: membershipId, householdId, joinedAt: { lte: now } },
		include: {
			household: { select: { timeZone: true } },
			notificationPreference: true,
			user: { select: { id: true, language: true, pushSubscriptions: { select: pushDeviceSelect } } },
		},
	});
	if (!member) return null;

	const live = items.filter((item) => item.expiresAt > now);
	const linked = retry ? new Set(retry.items.map((item) => item.logicalKey)) : null;
	const candidates = linked ? live.filter((item) => linked.has(item.logicalKey)) : live;
	if (existing && mode === "reschedule") {
		await tx.scheduledPushItem.deleteMany({ where: { deliveryId: existing.id } });
		await tx.scheduledPushDevice.deleteMany({ where: { deliveryId: existing.id } });
	}
	if (!candidates.length) {
		if (retry) {
			await skipRetryDevices(tx, retry.id, []);
			await tx.scheduledPushDelivery.update({
				where: { id: retry.id },
				data: getGroupState(
					retry.devices.filter(({ status }) => status !== "RETRY"),
					"SKIPPED",
				),
			});
		} else if (existing) {
			await tx.scheduledPushDelivery.update({
				where: { id: existing.id },
				data: { scheduledAt, status: "SKIPPED", retryAt: null, attemptedAt: now },
			});
		} else if (periodKey) {
			await tx.scheduledPushDelivery.create({
				data: { ...groupKey, periodKey, status: "SKIPPED", attemptedAt: now },
			});
		}
		return null;
	}

	const previous = existing
		? []
		: await tx.scheduledPushItem.findMany({
				where: { membershipId, kind, logicalKey: { in: candidates.map((item) => item.logicalKey) } },
				select: { logicalKey: true, delivery: { select: { status: true, devices: { select: { status: true } } } } },
			});
	// A moved reminder can move to a new minute after definite non-delivery.
	const sealed = new Set(previous.filter(({ delivery }) => mayHaveSent(delivery)).map((item) => item.logicalKey));
	const selected = candidates.filter((item) => !sealed.has(item.logicalKey));
	if (!selected.length) return null;

	const preferences = member.notificationPreference ?? defaultNotificationPreferences;
	const zone = member.household.timeZone;
	const enabled = isEnabled(preferences) && !isDuringQuietHours(preferences, scheduledAt, zone);
	const quietNow = isDuringQuietHours(preferences, now, zone);
	const subscriptions = enabled ? member.user.pushSubscriptions : [];
	let devices = quietNow ? [] : subscriptions;
	let retryAt: Date | null = null;
	if (retry) {
		const subscribed = new Set(subscriptions.map(({ id }) => id));
		const remaining = retry.devices.filter(
			({ status, subscriptionId, retryAt }) =>
				status !== "RETRY" || (subscribed.has(subscriptionId) && (!quietNow || (retryAt && retryAt > now))),
		);
		const retries = remaining.filter(({ status }) => status === "RETRY");
		if (remaining.length < retry.devices.length) {
			await skipRetryDevices(
				tx,
				retry.id,
				retries.map(({ subscriptionId }) => subscriptionId),
			);
		}
		const dueIds = new Set(
			retries.filter(({ retryAt }) => !retryAt || retryAt <= now).map(({ subscriptionId }) => subscriptionId),
		);
		devices = devices.filter(({ id }) => dueIds.has(id));
		if (!devices.length) {
			await tx.scheduledPushDelivery.update({ where: { id: retry.id }, data: getGroupState(remaining, "SKIPPED") });
			return null;
		}
		retryAt = getGroupRetryAt(retries.filter(({ subscriptionId }) => !dueIds.has(subscriptionId)));
	}

	const state = { status: devices.length ? ("SENDING" as const) : ("SKIPPED" as const), attemptedAt: now, retryAt };
	const delivery = existing
		? await tx.scheduledPushDelivery.update({ where: { id: existing.id }, data: { ...state, scheduledAt } })
		: await tx.scheduledPushDelivery.create({ data: { ...groupKey, periodKey, ...state } });

	if (!retry) {
		for (const item of selected) {
			const key = { membershipId, kind, logicalKey: item.logicalKey };
			const link = { taskId: item.taskId, deliveryId: delivery.id };
			await tx.scheduledPushItem.upsert({
				where: { membershipId_kind_logicalKey: key },
				create: { ...key, ...link },
				update: link,
			});
		}
	}
	if (!devices.length) return null;
	let originalTaskIds: string[] | undefined;
	if (retry) {
		if (selected.length < retry.items.length) {
			if (mayHaveSent(retry)) {
				// Already delivered links still need their full original item list.
				originalTaskIds = retry.items.map((item) => item.taskId).sort();
			} else {
				await tx.scheduledPushItem.deleteMany({
					where: { deliveryId: delivery.id, logicalKey: { notIn: selected.map((item) => item.logicalKey) } },
				});
			}
		}
		await tx.scheduledPushDevice.updateMany({
			where: { deliveryId: delivery.id, status: "RETRY", subscriptionId: { in: devices.map((device) => device.id) } },
			data: { status: "SENDING", retryAt: null },
		});
	} else {
		await tx.scheduledPushDevice.createMany({
			data: devices.map((device) => ({ deliveryId: delivery.id, subscriptionId: device.id, status: "SENDING" })),
		});
	}
	return {
		deliveryId: delivery.id,
		attemptedAt: now,
		userId: member.user.id,
		language: member.user.language,
		items: selected,
		devices,
		originalTaskIds,
		expiresAt: Math.min(...selected.map((item) => item.expiresAt.getTime())),
	};
};

type Claim = NonNullable<Awaited<ReturnType<typeof claimScheduledPush>>>;

export const sendClaimedScheduledPush = async (
	db: Database,
	claim: Claim,
	payload: PushPayload,
	clock: () => Date,
	sender: PushSender = sendSubscriptionPush,
) => {
	const outcomes = await Promise.all(
		claim.devices.map(async (device) => {
			const startedAt = clock().getTime();
			const remainingMs = claim.expiresAt - startedAt;
			if (remainingMs <= 0) {
				const stillLive = claim.items.some((item) => item.expiresAt.getTime() > startedAt);
				return {
					device,
					outcome: stillLive ? "RETRY" : "SKIPPED",
					retryAt: stillLive ? new Date(startedAt) : null,
				} as const;
			}
			const outcome = await sender(device, payload, Math.floor(remainingMs / 1000)).catch(() => "AMBIGUOUS" as const);
			// Only a confirmed provider rejection needs backoff.
			const retryAt = outcome === "RETRY" ? new Date(clock().getTime() + retryDelayMs) : null;
			return { device, outcome, retryAt };
		}),
	);
	const now = clock();
	await db.$transaction(async (tx) => {
		// A process that finishes after the abandonment cutoff cannot reopen that attempt.
		const { count } = await tx.scheduledPushDelivery.updateMany({
			where: { id: claim.deliveryId, status: "SENDING", attemptedAt: claim.attemptedAt },
			data: { attemptedAt: now },
		});
		if (!count) return;
		for (const { device, outcome, retryAt } of outcomes) {
			if (outcome === "GONE") await tx.pushSubscription.deleteMany({ where: device });
			const canRetry = retryAt && claim.items.some((item) => item.expiresAt > retryAt && item.expiresAt > now);
			const status = outcome === "GONE" || (outcome === "RETRY" && !canRetry) ? "FAILED" : outcome;
			await tx.scheduledPushDevice.update({
				where: { deliveryId_subscriptionId: { deliveryId: claim.deliveryId, subscriptionId: device.id } },
				data: { status, retryAt: canRetry ? retryAt : null },
			});
		}
		const devices = await tx.scheduledPushDevice.findMany({ where: { deliveryId: claim.deliveryId } });
		await tx.scheduledPushDelivery.update({
			where: { id: claim.deliveryId },
			data: getGroupState(devices, "FAILED"),
		});
	});
};
