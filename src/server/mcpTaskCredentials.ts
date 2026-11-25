import "server-only";

import { createHash } from "node:crypto";
import { type HouseholdRole, McpTaskScope } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { mcpTaskTokenPattern } from "@/lib/tasks/mcpInput";
import { lockAssignedTask } from "@/server/assignedTaskState";
import { householdProcedure, router } from "@/server/trpc";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export const canAssignWithMcpCredential = (scope: McpTaskScope, role: HouseholdRole) =>
	scope === "ASSIGN" && role !== "DOER";

export const getMcpTaskCredential = async (tx: TransactionClient, token: string) => {
	const credential = await tx.mcpTaskCredential.findUnique({
		where: { tokenHash: createHash("sha256").update(token).digest("hex"), revokedAt: null },
		select: {
			scope: true,
			membership: {
				select: { role: true, userId: true, householdId: true, household: { select: { timeZone: true } } },
			},
		},
	});
	if (!credential) throw new TRPCError({ code: "UNAUTHORIZED" });
	return credential;
};

export const readMcpTaskToken = (headers: Headers) => {
	const token = headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
	return token && mcpTaskTokenPattern.test(token) ? token : null;
};

const issueInput = z.strictObject({
	householdId: z.string().min(1),
	scope: z.enum(McpTaskScope),
	tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
});

const revokeInput = z.strictObject({
	householdId: z.string().min(1),
	id: z.string().min(1),
});

export const mcpTaskCredentialsRouter = router({
	issue: householdProcedure(issueInput).mutation(({ ctx, input }) =>
		prisma.$transaction(async (tx) => {
			const { householdId, scope, tokenHash } = input;
			await lockAssignedTask(tx, "", householdId);
			const member = await tx.householdMember.findUnique({
				where: { householdId_userId: { householdId, userId: ctx.session.user.id } },
				select: { id: true, role: true },
			});
			if (!member || (scope === "ASSIGN" && !canAssignWithMcpCredential(scope, member.role))) {
				throw new TRPCError({ code: "FORBIDDEN" });
			}
			const existing = await tx.mcpTaskCredential.findUnique({ where: { tokenHash }, select: { id: true } });
			if (existing) throw new TRPCError({ code: "CONFLICT", message: "Generate a fresh credential" });
			return tx.mcpTaskCredential.create({
				data: { membershipId: member.id, scope, tokenHash },
				select: { id: true, scope: true },
			});
		}),
	),
	revoke: householdProcedure(revokeInput).mutation(async ({ ctx, input }) => {
		await prisma.mcpTaskCredential.updateMany({
			where: {
				id: input.id,
				revokedAt: null,
				membership: { householdId: ctx.household.id, userId: ctx.session.user.id },
			},
			data: { revokedAt: new Date() },
		});
		return { ok: true };
	}),
});
