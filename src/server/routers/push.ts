import "server-only";

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getServerT } from "@/lib/i18nServer";
import { defaultNotificationPreferences } from "@/lib/notificationPreferences";
import { prisma } from "@/lib/prisma";
import { broadcastPush, isPushConfigured } from "@/lib/push";
import { recapPreferenceSchema } from "@/lib/taskRecaps";
import { clockTimeSchema } from "@/lib/taskReminders";
import { isValidTimeZone } from "@/lib/timeZones";
import { lockAssignedTask } from "@/server/assignedTaskState";
import { householdProcedure, protectedProcedure, publicProcedure, router } from "@/server/trpc";
import { config } from "@/server-config";

const subscriptionSchema = z.object({
	endpoint: z.url(),
	keys: z.object({
		p256dh: z.string(),
		auth: z.string(),
	}),
});

const unsubscribeSchema = z.object({
	endpoint: z.url(),
});

const testPushSchema = z.object({
	householdId: z.string().min(1),
});

const preferencesEditSchema = testPushSchema.extend({
	taskReminders: z.boolean().optional(),
	householdActivity: z.boolean().optional(),
	quietHours: z
		.object({ from: clockTimeSchema, until: clockTimeSchema })
		.refine(({ from, until }) => from !== until)
		.nullable()
		.optional(),
	recap: recapPreferenceSchema.refine(({ timeZone }) => timeZone == null || isValidTimeZone(timeZone)).optional(),
});

const preferenceSelect = {
	taskReminders: true,
	householdActivity: true,
	quietFrom: true,
	quietUntil: true,
	recapFrequency: true,
	recapTime: true,
	recapDay: true,
	recapFollowOpen: true,
	recapTimeZone: true,
} as const;

export const pushRouter = router({
	preferences: householdProcedure(testPushSchema).query(async ({ ctx }) => {
		const member = await prisma.householdMember.findUniqueOrThrow({
			where: { householdId_userId: { householdId: ctx.household.id, userId: ctx.session.user.id } },
			select: {
				notificationPreference: { select: preferenceSelect },
				household: { select: { timeZone: true } },
			},
		});
		return {
			...(member.notificationPreference ?? defaultNotificationPreferences),
			timeZone: member.household.timeZone,
		};
	}),

	updatePreferences: householdProcedure(preferencesEditSchema).mutation(async ({ ctx, input }) =>
		prisma.$transaction(async (tx) => {
			const householdId = ctx.household.id;
			await lockAssignedTask(tx, "", householdId);
			const member = await tx.householdMember.findUnique({
				where: { householdId_userId: { householdId, userId: ctx.session.user.id } },
				select: {
					id: true,
					notificationPreference: { select: preferenceSelect },
					household: { select: { timeZone: true } },
				},
			});
			if (!member) throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of this household" });
			const { taskReminders, householdActivity, quietHours, recap } = input;
			const current = member.notificationPreference ?? defaultNotificationPreferences;
			const scheduleChanged =
				recap &&
				((recap.frequency !== undefined && recap.frequency !== current.recapFrequency) ||
					(recap.time !== undefined && recap.time !== current.recapTime) ||
					(recap.day !== undefined && recap.day !== current.recapDay) ||
					(recap.timeZone !== undefined && recap.timeZone !== current.recapTimeZone));
			const update = {
				taskReminders,
				householdActivity,
				recapFrequency: recap?.frequency,
				recapTime: recap?.time,
				recapDay: recap?.day,
				recapFollowOpen: recap?.followOpen,
				recapTimeZone: recap?.timeZone,
				recapScheduleUpdatedAt: scheduleChanged ? new Date() : undefined,
				...(quietHours === undefined
					? {}
					: { quietFrom: quietHours?.from ?? null, quietUntil: quietHours?.until ?? null }),
			};
			const result = await tx.notificationPreference.upsert({
				where: { membershipId: member.id },
				create: { ...update, membershipId: member.id },
				update,
				select: { membershipId: true, ...preferenceSelect },
			});
			return { ...result, timeZone: member.household.timeZone };
		}),
	),

	getPublicKey: publicProcedure.query(() => {
		const publicKey = config.vapidPublicKey;

		if (!publicKey || !isPushConfigured()) {
			throw new TRPCError({ code: "NOT_FOUND", message: "Missing VAPID public key" });
		}

		return { publicKey };
	}),

	subscribe: protectedProcedure.input(subscriptionSchema).mutation(async ({ ctx, input }) => {
		const userId = ctx.session.user.id;
		const { endpoint, keys } = input;

		const existing = await prisma.pushSubscription.findUnique({
			where: { endpoint },
			select: { userId: true },
		});

		if (existing && existing.userId !== userId) {
			throw new TRPCError({ code: "FORBIDDEN", message: "Subscription is registered to another user" });
		}

		const userAgent = ctx.req?.headers.get("user-agent") ?? null;

		await prisma.pushSubscription.upsert({
			where: { endpoint },
			update: {
				userId,
				p256dh: keys.p256dh,
				auth: keys.auth,
				userAgent,
			},
			create: {
				userId,
				endpoint,
				p256dh: keys.p256dh,
				auth: keys.auth,
				userAgent,
			},
		});

		return { ok: true };
	}),

	unsubscribe: protectedProcedure.input(unsubscribeSchema).mutation(async ({ ctx, input }) => {
		const userId = ctx.session.user.id;

		await prisma.pushSubscription.deleteMany({
			where: { endpoint: input.endpoint, userId },
		});

		return { ok: true };
	}),

	test: householdProcedure(testPushSchema).mutation(async ({ ctx }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;
		const t = await getServerT(ctx.session.user.language);

		if (!isPushConfigured()) {
			throw new TRPCError({ code: "BAD_REQUEST", message: "Push is not configured" });
		}

		await broadcastPush(
			{
				title: t("tskr test notification"),
				body: t("This is a test push from tskr."),
				url: "/",
				icon: "/icon-192.png",
				badge: "/icon-192.png",
			},
			{ householdId, userId },
		);

		return { ok: true };
	}),
});
