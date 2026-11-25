import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { publishDashboardUpdate } from "@/lib/events";
import { prisma } from "@/lib/prisma";
import { createOneOffFromSharedPreset } from "@/server/assignedTaskCreation";
import { lockAssignedTask } from "@/server/assignedTaskState";

const credentialPrefix = "tskr_ha_";

export const createHomeAssistantCredential = () => credentialPrefix + randomBytes(32).toString("base64url");

export const digestHomeAssistantCredential = (credential: string) =>
	createHash("sha256").update(credential).digest("hex");

export const getHomeAssistantCredential = (authorization: string | null) => {
	if (authorization?.slice(0, 7).toLowerCase() !== "bearer ") return undefined;
	const credential = authorization.slice(7);
	if (
		credential.startsWith(credentialPrefix) &&
		/^[A-Za-z0-9_-]{43}$/.test(credential.slice(credentialPrefix.length))
	) {
		return credential;
	}
};

export const ingestHomeAssistantEvent = async (credentialDigest: string, eventId: string) => {
	const result = await prisma
		.$transaction(async (tx) => {
			// The credential determines the household. A no-match update acquires SQLite's write lock
			// before configuration, membership, or receipt reads across all deliveries and revocations.
			await lockAssignedTask(tx, "", "");
			const integration = await tx.homeAssistantIntegration.findUnique({
				where: { credentialDigest },
				select: {
					id: true,
					householdId: true,
					presetId: true,
					createdByMemberId: true,
					assigneeMemberId: true,
					revokedAt: true,
				},
			});
			if (!integration || integration.revokedAt) return { outcome: "unauthorized" } as const;

			const { id: integrationId, householdId, presetId, createdByMemberId, assigneeMemberId } = integration;
			const issuer = await tx.householdMember.findFirst({
				where: { id: createdByMemberId, householdId, role: { in: ["DICTATOR", "APPROVER"] } },
				select: { userId: true },
			});
			if (!issuer) return { outcome: "forbidden" } as const;

			const receipt = await tx.homeAssistantTaskEvent.findUnique({
				where: { integrationId_eventId: { integrationId, eventId } },
				select: { assignedTaskId: true },
			});
			if (receipt) return { outcome: "replay", taskId: receipt.assignedTaskId } as const;

			const assignee = assigneeMemberId
				? await tx.householdMember.findFirst({
						where: { id: assigneeMemberId, householdId },
						select: { userId: true },
					})
				: null;
			if (assigneeMemberId && !assignee) return { outcome: "unavailable" } as const;

			const task = await createOneOffFromSharedPreset(tx, {
				householdId,
				presetId,
				assignedById: issuer.userId,
				assigneeId: assignee?.userId ?? null,
			});
			await tx.homeAssistantTaskEvent.create({ data: { integrationId, eventId, assignedTaskId: task.id } });
			return { outcome: "created", taskId: task.id, householdId } as const;
		})
		.catch((error: unknown) => {
			if (error instanceof TRPCError && error.code === "BAD_REQUEST") {
				return { outcome: "unavailable" } as const;
			}
			throw error;
		});

	if (result.outcome === "created") publishDashboardUpdate(result.householdId);
	return result;
};
