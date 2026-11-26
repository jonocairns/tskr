import webPush, { type PushSubscription as WebPushSubscription } from "web-push";

import { prisma } from "@/lib/prisma";
import { config } from "@/server-config";

export type PushPayload = {
	title: string;
	body: string;
	url?: string;
	icon?: string;
	badge?: string;
};

export type PushDevice = { id: string; endpoint: string; p256dh: string; auth: string };

export type PushOutcome = "SENT" | "GONE" | "RETRY" | "FAILED" | "AMBIGUOUS";
export type PushSender = (device: PushDevice, payload: PushPayload, ttl: number) => Promise<PushOutcome>;

const { vapidPublicKey, vapidPrivateKey, vapidSubject } = config;
const pushConfigured = Boolean(vapidPublicKey && vapidPrivateKey);

if (pushConfigured) {
	webPush.setVapidDetails(vapidSubject, vapidPublicKey as string, vapidPrivateKey as string);
}

const toWebPushSubscription = ({ endpoint, p256dh, auth }: PushDevice): WebPushSubscription => ({
	endpoint,
	keys: { p256dh, auth },
});

export const isPushConfigured = () => pushConfigured;

export const sendSubscriptionPush: PushSender = async (device, payload, ttl) => {
	try {
		await webPush.sendNotification(toWebPushSubscription(device), JSON.stringify(payload), {
			TTL: ttl,
			timeout: 10_000,
		});
		return "SENT";
	} catch (error) {
		const statusCode = error instanceof webPush.WebPushError ? error.statusCode : undefined;
		if (statusCode === 404 || statusCode === 410) return "GONE";
		// These are explicit provider rejections. Timeouts, network errors and gateway failures
		// can happen after acceptance, so scheduled deliveries cannot automatically replay them.
		if (statusCode === 429 || statusCode === 503) return "RETRY";
		if (statusCode && statusCode >= 400 && statusCode < 500 && statusCode !== 408) return "FAILED";
		return "AMBIGUOUS";
	}
};

export const pushDeviceSelect = { id: true, endpoint: true, p256dh: true, auth: true } as const;

export const removeGonePushDevice = (db: Pick<typeof prisma, "pushSubscription">, device: PushDevice) =>
	db.pushSubscription.deleteMany({ where: device });

export const broadcastPush = async (
	payload: PushPayload,
	options?: {
		householdId?: string | null;
		excludeUserId?: string | null;
		userId?: string | null;
		householdActivity?: boolean;
	},
) => {
	if (!pushConfigured) return { sent: 0, removed: 0 };

	const { householdId, excludeUserId, userId, householdActivity } = options ?? {};
	const subscriptions = await prisma.pushSubscription.findMany({
		where: {
			...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
			...(userId ? { userId } : {}),
			...(householdId
				? {
						user: {
							memberships: {
								some: {
									householdId,
									...(householdActivity
										? {
												OR: [{ notificationPreference: null }, { notificationPreference: { householdActivity: true } }],
											}
										: {}),
								},
							},
						},
					}
				: {}),
		},
		select: pushDeviceSelect,
	});

	const results = await Promise.all(
		subscriptions.map(async (subscription) => {
			const outcome = await sendSubscriptionPush(subscription, payload, 28 * 24 * 60 * 60);
			if (outcome === "GONE") {
				const { count } = await removeGonePushDevice(prisma, subscription);
				return { sent: 0, removed: count };
			}
			if (outcome !== "SENT") console.error("[push] send failed", outcome);
			return { sent: outcome === "SENT" ? 1 : 0, removed: 0 };
		}),
	);

	return results.reduce((acc, result) => ({ sent: acc.sent + result.sent, removed: acc.removed + result.removed }), {
		sent: 0,
		removed: 0,
	});
};
