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

export const getAuthorizedHomeAssistantIntegration = async (
	credentialDigest: string,
	db: Pick<typeof prisma, "homeAssistantIntegration" | "householdMember"> = prisma,
) => {
	const integration = await db.homeAssistantIntegration.findUnique({
		where: { credentialDigest, revokedAt: null },
		select: { id: true, householdId: true, presetId: true, createdByMemberId: true, assigneeMemberId: true },
	});
	if (!integration) return { outcome: "unauthorized" } as const;
	const issuer = await db.householdMember.findFirst({
		where: {
			id: integration.createdByMemberId,
			householdId: integration.householdId,
			role: { in: ["DICTATOR", "APPROVER"] },
		},
		select: { userId: true },
	});
	if (!issuer) return { outcome: "forbidden" } as const;
	return { outcome: "authorized", integration, issuerId: issuer.userId } as const;
};

export const ingestHomeAssistantEvent = async (credentialDigest: string, eventId: string) => {
	const result = await prisma
		.$transaction(async (tx) => {
			// Recheck the credential under SQLite's write lock before configuration and receipt reads.
			await lockAssignedTask(tx, "", "");
			const auth = await getAuthorizedHomeAssistantIntegration(credentialDigest, tx);
			if (auth.outcome !== "authorized") return auth;
			const { id: integrationId, householdId, presetId, assigneeMemberId } = auth.integration;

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
				assignedById: auth.issuerId,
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
