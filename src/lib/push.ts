import { createECDH } from "node:crypto";
import { request } from "node:https";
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
const configurePush = () => {
	if (!vapidPublicKey || !vapidPrivateKey) return false;
	try {
		const curve = createECDH("prime256v1");
		curve.setPrivateKey(Buffer.from(vapidPrivateKey, "base64url"));
		if (!curve.getPublicKey().equals(Buffer.from(vapidPublicKey, "base64url"))) {
			throw new Error("Mismatched VAPID keys");
		}
		webPush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
		return true;
	} catch {
		// Validation errors can contain the configured subject. Keep the warning free of config values.
		console.warn("[push] Invalid VAPID configuration. Push is disabled.");
		return false;
	}
};
const pushConfigured = configurePush();

const toWebPushSubscription = ({ endpoint, p256dh, auth }: PushDevice): WebPushSubscription => ({
	endpoint,
	keys: { p256dh, auth },
});

export const isPushConfigured = () => pushConfigured;

const pushDeadlineMs = 10_000;

const classifyPushResponse = (statusCode?: number) => {
	if (statusCode && statusCode >= 200 && statusCode < 300) return "SENT";
	if (statusCode === 404 || statusCode === 410) return "GONE";
	// Only a complete provider rejection can be retried. Gateway and network failures can follow acceptance.
	if (statusCode === 429 || statusCode === 503) return "RETRY";
	if (statusCode && statusCode >= 400 && statusCode < 500 && statusCode !== 408) return "FAILED";
	return "AMBIGUOUS";
};

export const sendSubscriptionPush: PushSender = async (device, payload, ttl) => {
	if (!pushConfigured) return "FAILED";
	try {
		const { endpoint, method, headers, body } = webPush.generateRequestDetails(
			toWebPushSubscription(device),
			JSON.stringify(payload),
			{ TTL: ttl },
		);
		return await new Promise<PushOutcome>((resolve) => {
			const finish = (outcome: PushOutcome) => {
				clearTimeout(deadline);
				resolve(outcome);
			};
			const interrupted = () => finish("AMBIGUOUS");
			const req = request(endpoint, { method, headers }, (response) => {
				response.on("aborted", interrupted);
				response.on("error", interrupted);
				response.on("close", interrupted);
				response.on("end", () => finish(response.complete ? classifyPushResponse(response.statusCode) : "AMBIGUOUS"));
				response.resume();
			});
			const deadline = setTimeout(() => {
				interrupted();
				req.destroy();
			}, pushDeadlineMs);
			req.on("error", interrupted);
			req.on("close", interrupted);
			try {
				req.end(body);
			} catch {
				interrupted();
				req.destroy();
			}
		});
	} catch {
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
