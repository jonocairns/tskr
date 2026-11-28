import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { prisma } from "@/lib/prisma";
import { buildTasksHref, buildTodoTaskHref } from "@/lib/tasks/href";
import { mcpAddTaskInput } from "@/lib/tasks/mcpInput";
import { getTaskSuggestions, getTasksTodoData } from "@/lib/tasks/queries";
import { DEFAULT_TIME_ZONE } from "@/lib/timeZones";
import { createOneOffFromSharedPreset, createPersonalOneOff } from "@/server/assignedTaskCreation";
import { lockAssignedTask } from "@/server/assignedTaskState";
import { canAssignWithMcpCredential, getMcpTaskCredential, readMcpTaskToken } from "@/server/mcpTaskCredentials";
import { refreshHouseholdTaskOccurrences } from "@/server/taskSchedules";
import { config } from "@/server-config";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const linkToTskr = (path: string) => new URL(path, config.appUrl).href;
const MAX_TASK_BODY_BYTES = 4_096;

type AddTaskInput = z.infer<typeof mcpAddTaskInput>;

const listTasks = async (token: string) => {
	const { membership: verifiedMember } = await getMcpTaskCredential(prisma, token);
	const now = new Date();
	await refreshHouseholdTaskOccurrences(verifiedMember.householdId, now);
	return prisma.$transaction(async (tx) => {
		const { scope, membership } = await getMcpTaskCredential(tx, token);
		const { userId, householdId, role, household } = membership;
		const [entries, sharedTasks, assignees] = await Promise.all([
			getTasksTodoData({
				householdId,
				actingUserId: userId,
				userId: "all",
				now,
				timeZone: household.timeZone ?? DEFAULT_TIME_ZONE,
				db: tx,
			}),
			scope === "READ" ? [] : getTaskSuggestions(householdId, tx),
			canAssignWithMcpCredential(scope, role)
				? tx.householdMember.findMany({
						where: { householdId },
						select: { user: { select: { id: true, name: true, email: true } } },
						orderBy: { joinedAt: "asc" },
					})
				: [],
		]);
		return {
			href: linkToTskr(buildTasksHref(householdId, { userId: "all" })),
			tasks: entries.map(({ id, label, group, assigneeId, assigneeLabel, state, points, progress, cadenceTarget }) => ({
				id,
				label,
				group,
				assigneeId,
				assigneeLabel,
				state,
				points,
				progress,
				target: cadenceTarget,
				href: linkToTskr(buildTodoTaskHref(householdId, id, assigneeId)),
			})),
			sharedTasks,
			assignees: assignees.map(({ user }) => ({ id: user.id, name: user.name ?? user.email ?? "Unknown" })),
		};
	});
};

const authorizeAssignee = (
	{ scope, membership }: Awaited<ReturnType<typeof getMcpTaskCredential>>,
	input: AddTaskInput,
) => {
	const { userId, role } = membership;
	const assigneeId = "sharedTaskId" in input && input.assigneeId !== undefined ? input.assigneeId : userId;
	if (scope === "READ" || (assigneeId !== userId && !canAssignWithMcpCredential(scope, role))) {
		throw new TRPCError({ code: "FORBIDDEN" });
	}
	return assigneeId;
};

const addTask = (token: string, input: AddTaskInput) =>
	prisma.$transaction(async (tx) => {
		// Recheck the credential and permission under the lock so revocation can't race a task write.
		await lockAssignedTask(tx, "", "");
		const credential = await getMcpTaskCredential(tx, token);
		const { householdId, userId } = credential.membership;
		const assigneeId = authorizeAssignee(credential, input);
		const task =
			"label" in input
				? await createPersonalOneOff(tx, { householdId, userId, label: input.label })
				: await createOneOffFromSharedPreset(tx, {
						householdId,
						presetId: input.sharedTaskId,
						assignedById: userId,
						assigneeId,
					});
		return {
			id: task.id,
			assigneeId: task.assignedToId,
			href: linkToTskr(buildTodoTaskHref(householdId, task.id, task.assignedToId)),
		};
	});

const respond = async (req: Request, operation: (token: string) => Promise<unknown>) => {
	const token = readMcpTaskToken(req.headers);
	if (token) {
		try {
			return json(await operation(token));
		} catch (error) {
			if (!(error instanceof TRPCError)) return json({ error: "Task request failed" }, 500);
			if (error.code === "FORBIDDEN") return json({ error: "Credential does not permit this operation" }, 403);
			if (error.code === "PAYLOAD_TOO_LARGE") return json({ error: "Task request body too large" }, 413);
			if (error.code === "BAD_REQUEST") return json({ error: "Invalid task or assignee" }, 400);
			if (error.code !== "UNAUTHORIZED") return json({ error: "Task request failed" }, 500);
		}
	}
	return json({ error: "Invalid MCP task credential" }, 401);
};

export const GET = (req: Request) => respond(req, listTasks);

export const POST = (req: Request) =>
	respond(req, async (token) => {
		const credential = await getMcpTaskCredential(prisma, token);
		if (credential.scope === "READ") throw new TRPCError({ code: "FORBIDDEN" });
		const parsedBody = await readBoundedJson(req, MAX_TASK_BODY_BYTES);
		if (parsedBody.status === 413) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE" });
		if (parsedBody.status !== 200) throw new TRPCError({ code: "BAD_REQUEST" });
		const input = mcpAddTaskInput.safeParse(parsedBody.body);
		if (!input.success) throw new TRPCError({ code: "BAD_REQUEST" });
		authorizeAssignee(credential, input.data);
		return addTask(token, input.data);
	});
