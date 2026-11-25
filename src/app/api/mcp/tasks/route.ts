import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { buildTasksHref, buildTodoTaskHref } from "@/lib/tasks/href";
import { mcpAddTaskInput } from "@/lib/tasks/mcpInput";
import { getTaskSuggestions, getTasksTodoData } from "@/lib/tasks/queries";
import { DEFAULT_TIME_ZONE } from "@/lib/timeZones";
import { createOneOffFromSharedPreset, createPersonalOneOff } from "@/server/assignedTaskCreation";
import { lockAssignedTask } from "@/server/assignedTaskState";
import { canAssignWithMcpCredential, getMcpTaskCredential, readMcpTaskToken } from "@/server/mcpTaskCredentials";
import { config } from "@/server-config";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const linkToTskr = (path: string) => new URL(path, config.appUrl).href;

const listTasks = (token: string) =>
	prisma.$transaction(async (tx) => {
		const { scope, membership } = await getMcpTaskCredential(tx, token);
		const { userId, householdId, role, household } = membership;
		const [entries, sharedTasks, assignees] = await Promise.all([
			getTasksTodoData({
				householdId,
				actingUserId: userId,
				userId: "all",
				timeZone: household.timeZone ?? DEFAULT_TIME_ZONE,
				db: tx,
			}),
			scope === "READ" ? [] : getTaskSuggestions(householdId, tx),
			canAssignWithMcpCredential(scope, role)
				? tx.householdMember.findMany({
						where: { householdId },
						select: { user: { select: { id: true, name: true } } },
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
			assignees: assignees.map(({ user }) => user),
		};
	});

const addTask = (token: string, input: z.infer<typeof mcpAddTaskInput>) =>
	prisma.$transaction(async (tx) => {
		// SQLite's write lock covers the database. Take it before resolving even the credential's household.
		await lockAssignedTask(tx, "", "");
		const { scope, membership } = await getMcpTaskCredential(tx, token);
		const { householdId, userId, role } = membership;
		const assigneeId = "sharedTaskId" in input && input.assigneeId !== undefined ? input.assigneeId : userId;
		if (scope === "READ" || (assigneeId !== userId && !canAssignWithMcpCredential(scope, role))) {
			throw new TRPCError({ code: "FORBIDDEN" });
		}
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
			if (error.code === "BAD_REQUEST") return json({ error: "Invalid task or assignee" }, 400);
			if (error.code !== "UNAUTHORIZED") return json({ error: "Task request failed" }, 500);
		}
	}
	return json({ error: "Invalid MCP task credential" }, 401);
};

export const GET = (req: Request) => respond(req, listTasks);

export const POST = (req: Request) =>
	respond(req, async (token) => {
		const body: unknown = await req.json().catch(() => null);
		const input = mcpAddTaskInput.safeParse(body);
		if (!input.success) throw new TRPCError({ code: "BAD_REQUEST" });
		return addTask(token, input.data);
	});
