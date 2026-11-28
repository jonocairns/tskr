import "server-only";

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getSharedPresetWhere } from "@/lib/presetVisibility";
import { prisma } from "@/lib/prisma";
import { requireSharedTaskPreset } from "@/server/assignedTaskCreation";
import { lockAssignedTask } from "@/server/assignedTaskState";
import { createHomeAssistantCredential, digestHomeAssistantCredential } from "@/server/homeAssistant";
import { approverProcedure, router } from "@/server/trpc";

const scopeSchema = z.object({ householdId: z.string().min(1) });
const createSchema = scopeSchema.extend({
	presetId: z.string().min(1),
	assigneeMemberId: z.string().min(1).nullable(),
});
const revokeSchema = scopeSchema.extend({ id: z.string().min(1) });

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const requireCurrentApprover = async (tx: TransactionClient, householdId: string, userId: string) => {
	const member = await tx.householdMember.findFirst({
		where: { householdId, userId, role: { in: ["DICTATOR", "APPROVER"] } },
		select: { id: true },
	});
	if (!member) throw new TRPCError({ code: "FORBIDDEN" });
	return member;
};

export const homeAssistantRouter = router({
	list: approverProcedure(scopeSchema).query(async ({ ctx }) => {
		const householdId = ctx.household.id;
		const [integrations, presets, members] = await Promise.all([
			prisma.homeAssistantIntegration.findMany({
				where: { householdId, revokedAt: null },
				select: {
					id: true,
					presetId: true,
					assigneeMemberId: true,
					createdByMemberId: true,
				},
				orderBy: { createdAt: "desc" },
			}),
			prisma.presetTask.findMany({
				where: getSharedPresetWhere(householdId),
				select: { id: true, label: true },
				orderBy: { label: "asc" },
			}),
			prisma.householdMember.findMany({
				where: { householdId },
				select: { id: true, role: true, user: { select: { name: true, email: true } } },
				orderBy: { joinedAt: "asc" },
			}),
		]);

		const membersById = new Map(members.map((member) => [member.id, member]));
		const sharedLabels = new Map(presets.map(({ id, label }) => [id, label]));
		const approvers = new Set(members.filter((member) => member.role !== "DOER").map((member) => member.id));
		return {
			presets,
			members: members.map(({ id, user }) => ({ id, name: user.name ?? user.email })),
			integrations: integrations.map(({ id, assigneeMemberId, createdByMemberId, presetId }) => {
				const assignee = assigneeMemberId ? membersById.get(assigneeMemberId) : null;
				const taskLabel = sharedLabels.get(presetId) ?? null;
				return {
					id,
					taskLabel,
					isOpen: assigneeMemberId === null,
					assignee: assignee ? { name: assignee.user.name ?? assignee.user.email } : null,
					unavailable: taskLabel === null || !approvers.has(createdByMemberId) || assignee === undefined,
				};
			}),
		};
	}),

	create: approverProcedure(createSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const { presetId, assigneeMemberId } = input;
		const credential = createHomeAssistantCredential();
		const integration = await prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, "", householdId);
			const issuer = await requireCurrentApprover(tx, householdId, ctx.session.user.id);
			await requireSharedTaskPreset(tx, householdId, presetId);
			if (assigneeMemberId) {
				const assignee = await tx.householdMember.findFirst({
					where: { id: assigneeMemberId, householdId },
					select: { id: true },
				});
				if (!assignee) throw new TRPCError({ code: "BAD_REQUEST", message: "Assignee not found in household" });
			}
			return tx.homeAssistantIntegration.create({
				data: {
					householdId,
					presetId,
					createdByMemberId: issuer.id,
					assigneeMemberId,
					credentialDigest: digestHomeAssistantCredential(credential),
				},
				select: { id: true },
			});
		});
		return { id: integration.id, credential };
	}),

	revoke: approverProcedure(revokeSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		await prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, "", householdId);
			await requireCurrentApprover(tx, householdId, ctx.session.user.id);
			await tx.homeAssistantIntegration.updateMany({
				where: { id: input.id, householdId, revokedAt: null },
				data: { revokedAt: new Date() },
			});
		});
		return { ok: true };
	}),
});
