import { execFileSync } from "node:child_process";
import { createECDH, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import path from "node:path";
import { Temporal } from "@js-temporal/polyfill";
import type { AssignedTask, Prisma } from "@prisma/client";
import { register } from "@/instrumentation";
import { getDashboardData } from "@/lib/dashboard/queries";
import { getServerT } from "@/lib/i18nServer";
import { prisma } from "@/lib/prisma";
import { broadcastPush, isPushConfigured, type PushSender, sendSubscriptionPush } from "@/lib/push";
import { getPerformedAtOptions } from "@/lib/taskPerformedAt";
import { TASK_RECAP_KIND } from "@/lib/taskRecaps";
import { readReminderSignInHref } from "@/lib/tasks/href";
import { getTasksManageData, getTasksTodoData, getTasksTodoPageData } from "@/lib/tasks/queries";
import type { TaskTimingInput } from "@/lib/taskTiming";
import { foldDefaultOpening, withDefaultOpening } from "@/lib/taskTimingForm";
import { getStartOfWeekInTimeZone } from "@/lib/timeZones";
import { getWeekViewData } from "@/lib/week-view/queries";
import { hasAssignedTaskCapacity, lockAssignedTask } from "@/server/assignedTaskState";
import { assignedTasksRouter } from "@/server/routers/assignedTasks";
import { logsRouter } from "@/server/routers/logs";
import { presetsRouter } from "@/server/routers/presets";
import { pushRouter } from "@/server/routers/push";
import { runTaskRecapTick } from "@/server/taskRecapRunner";
import { runTaskReminderTick } from "@/server/taskReminderRunner";
import { refreshHouseholdTaskOccurrences } from "@/server/taskSchedules";

// Exercise the production handlers and Prisma queries, substituting only auth,
// translations, push delivery, and an isolated database for this suite.
jest.mock("@/lib/prisma", () => {
	const { mkdtempSync } = jest.requireActual<typeof import("node:fs")>("node:fs");
	const { tmpdir } = jest.requireActual<typeof import("node:os")>("node:os");
	const { join } = jest.requireActual<typeof import("node:path")>("node:path");
	const { PrismaClient } = jest.requireActual<typeof import("@prisma/client")>("@prisma/client");
	const { PrismaBetterSqlite3 } = jest.requireActual<typeof import("@prisma/adapter-better-sqlite3")>(
		"@prisma/adapter-better-sqlite3",
	);
	const directory = mkdtempSync(join(tmpdir(), "tskr-assignment-tests-"));
	return {
		prisma: new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${join(directory, "test.db")}` }) }),
		directory,
	};
});

jest.mock("@/server/trpc", () => {
	const { initTRPC } = jest.requireActual<typeof import("@trpc/server")>("@trpc/server");
	const t = initTRPC.create();
	const procedure = (schema: import("zod").ZodTypeAny) => t.procedure.input(schema);
	return {
		router: t.router,
		protectedProcedure: t.procedure,
		publicProcedure: t.procedure,
		householdProcedure: procedure,
		approverProcedure: procedure,
	};
});
jest.mock("@/lib/i18nServer", () => ({
	getServerT: jest.fn(
		async () =>
			(key: string, params: Record<string, unknown> = {}) =>
				key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name])),
	),
}));
jest.mock("@/server-config", () => {
	const { config } = jest.requireActual<typeof import("@/server-config")>("@/server-config");
	const { generateVAPIDKeys } = jest.requireActual<typeof import("web-push")>("web-push");
	const { publicKey, privateKey } = generateVAPIDKeys();
	return {
		config: {
			...config,
			vapidPublicKey: publicKey,
			vapidPrivateKey: privateKey,
			vapidSubject: "mailto:test@example.invalid",
		},
	};
});
jest.mock("@/lib/push", () => {
	const actual = jest.requireActual<typeof import("@/lib/push")>("@/lib/push");
	return {
		...actual,
		isPushConfigured: jest.fn(() => false),
		broadcastPush: jest.fn(),
		sendSubscriptionPush: jest.fn(actual.sendSubscriptionPush),
	};
});

const { directory } = jest.requireMock("@/lib/prisma") as { directory: string };
const householdId = "household";
const context = (userId: string, activeHouseholdId = householdId) => ({
	req: undefined,
	session: { user: { id: userId, name: userId === "doer" ? "Sam" : "Alex" }, expires: "2099-01-01T00:00:00.000Z" },
	sessionTimestamps: { iat: undefined, lastActivity: undefined },
	household: {
		id: activeHouseholdId,
		membership: { requiresApprovalDefault: false, role: userId === "approver" ? "APPROVER" : "DOER" },
	},
});
const manage = assignedTasksRouter.createCaller(context("approver"));
const complete = assignedTasksRouter.createCaller(context("doer"));
const ownLogs = logsRouter.createCaller(context("doer"));
const approval = logsRouter.createCaller(context("approver"));
const presets = presetsRouter.createCaller(context("approver"));
const notifications = pushRouter.createCaller(context("doer"));

const makeTask = (overrides: Partial<Prisma.AssignedTaskUncheckedCreateInput> = {}) =>
	prisma.assignedTask.create({
		data: {
			householdId,
			presetId: "preset",
			assignedToId: "doer",
			assignedById: "approver",
			assignedAt: new Date("2024-01-01T00:00:00.000Z"),
			cadenceTarget: 1,
			cadenceIntervalMinutes: 1440,
			isRecurring: true,
			...overrides,
		},
	});
const makeLog = (task: AssignedTask, overrides: Partial<Prisma.PointLogUncheckedCreateInput> = {}) =>
	prisma.pointLog.create({
		data: {
			householdId,
			userId: "doer",
			presetId: "preset",
			assignedTaskId: task.id,
			description: "Vacuum",
			points: 3,
			status: "APPROVED",
			...overrides,
		},
	});
const qualifyingCount = (id: string) =>
	prisma.pointLog.count({
		where: { assignedTaskId: id, revertedAt: null, status: { in: ["PENDING", "APPROVED"] } },
	});

beforeAll(() => {
	execFileSync(
		process.execPath,
		[path.join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"],
		{
			cwd: process.cwd(),
			env: { ...process.env, DATABASE_URL: `file:${path.join(directory, "test.db")}` },
			stdio: "pipe",
			timeout: 30_000,
		},
	);
}, 30_000);

beforeEach(async () => {
	jest.mocked(isPushConfigured).mockReturnValue(false);
	jest.mocked(broadcastPush).mockReset();
	await prisma.pointLog.deleteMany();
	await prisma.assignedTask.deleteMany();
	await prisma.presetTask.deleteMany();
	await prisma.householdMember.deleteMany();
	await prisma.household.deleteMany();
	await prisma.user.deleteMany();
	await prisma.user.createMany({
		data: [{ id: "doer", name: "Sam" }, { id: "approver", name: "Alex" }, { id: "outsider" }],
	});
	await prisma.household.create({
		data: { id: householdId, name: "Test", timeZone: "Pacific/Auckland", createdById: "approver" },
	});
	await prisma.householdMember.createMany({
		data: [
			{ householdId, userId: "doer", role: "DOER" },
			{ householdId, userId: "approver", role: "APPROVER" },
		],
	});
	await prisma.presetTask.create({
		data: {
			id: "preset",
			householdId,
			createdById: "approver",
			label: "Vacuum",
			bucket: "QUICK",
			isShared: true,
			approvalOverride: "REQUIRE",
		},
	});
});

afterAll(async () => {
	await prisma.$disconnect();
	rmSync(directory, { recursive: true, force: true });
});

test.each([true, false])("serializes concurrent completions (recurring: %s)", async (isRecurring) => {
	const task = await makeTask({ isRecurring });
	const attempts = await Promise.allSettled([
		complete.complete({ householdId, id: task.id }),
		complete.complete({ householdId, id: task.id }),
	]);
	expect(attempts.map((attempt) => attempt.status).sort()).toEqual(["fulfilled", "rejected"]);
	expect(await qualifyingCount(task.id)).toBe(1);
	const rejected = attempts.find((attempt) => attempt.status === "rejected");
	expect(rejected?.status === "rejected" && rejected.reason.code).toBe("BAD_REQUEST");
});

test("blocks resubmission after a replacement fills the one-off target", async () => {
	const task = await makeTask({ isRecurring: false });
	const original = (await complete.complete({ householdId, id: task.id })).entry;
	await approval.updateStatus({ id: original.id, action: "reject" });
	const replacement = (await complete.complete({ householdId, id: task.id })).entry;
	await expect(ownLogs.updateStatus({ id: original.id, action: "resubmit" })).rejects.toMatchObject({
		code: "BAD_REQUEST",
	});
	expect(await qualifyingCount(task.id)).toBe(1);
	expect((await prisma.pointLog.findUniqueOrThrow({ where: { id: original.id } })).status).toBe("REJECTED");
	await approval.updateStatus({ id: replacement.id, action: "approve" });
	expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("COMPLETED");
});

test("serializes competing resubmission and replacement completion", async () => {
	const task = await makeTask({ isRecurring: false });
	const original = (await complete.complete({ householdId, id: task.id })).entry;
	await approval.updateStatus({ id: original.id, action: "reject" });
	const attempts = await Promise.allSettled([
		ownLogs.updateStatus({ id: original.id, action: "resubmit" }),
		complete.complete({ householdId, id: task.id }),
	]);
	expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
	expect(await qualifyingCount(task.id)).toBe(1);
});

test("resubmits into the original household-local cadence, independently of today's progress", async () => {
	const task = await makeTask();
	const originalDate = new Date("2024-01-07T10:30:00.000Z"); // Sunday 23:30 NZDT
	const original = await makeLog(task, { status: "REJECTED", createdAt: originalDate });
	await makeLog(task, { createdAt: new Date("2024-01-07T11:00:00.000Z") }); // Monday 00:00 NZDT
	await makeLog(task); // Current cycle is already full, too.
	await ownLogs.updateStatus({ id: original.id, action: "resubmit" });
	expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
		status: "PENDING",
		createdAt: originalDate,
	});
	await approval.updateStatus({ id: original.id, action: "reject" });
	await makeLog(task, { createdAt: originalDate });
	await expect(ownLogs.updateStatus({ id: original.id, action: "resubmit" })).rejects.toMatchObject({
		code: "BAD_REQUEST",
	});
});

test("reconciles status when a recurring task with old approved history becomes one-off", async () => {
	const task = await makeTask();
	await makeLog(task, { createdAt: new Date("2024-01-02T00:00:00.000Z") });
	const result = await manage.update({ householdId, id: task.id, isRecurring: false, cadenceTarget: 4 });
	expect(result.assignedTask).toMatchObject({ isRecurring: false, cadenceTarget: 1, status: "COMPLETED" });
	await expect(complete.complete({ householdId, id: task.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
	const recurring = await manage.update({ householdId, id: task.id, isRecurring: true });
	expect(recurring.assignedTask.status).toBe("ACTIVE");
	expect(await prisma.pointLog.count({ where: { assignedTaskId: task.id } })).toBe(1);
});

test("pending conversion stays active until approval, then reversion reopens it", async () => {
	const task = await makeTask();
	const log = await makeLog(task, { status: "PENDING" });
	const converted = await manage.update({ householdId, id: task.id, isRecurring: false });
	expect(converted.assignedTask.status).toBe("ACTIVE");
	await expect(complete.complete({ householdId, id: task.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
	await approval.updateStatus({ id: log.id, action: "approve" });
	expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("COMPLETED");
	await ownLogs.updateStatus({ id: log.id, action: "revert" });
	expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("ACTIVE");
	await expect(complete.complete({ householdId, id: task.id })).resolves.toMatchObject({
		entry: { status: "PENDING" },
	});
});

test("keeps one-off targets normalized on partial updates", async () => {
	const task = await makeTask({ isRecurring: false });
	const result = await manage.update({ householdId, id: task.id, cadenceTarget: 9 });
	expect(result.assignedTask.cadenceTarget).toBe(1);
});

test.each(["PENDING", "APPROVED"] as const)(
	"To do eligibility includes every household member's %s completions outside the Done range",
	async (status) => {
		const task = await makeTask({ cadenceIntervalMinutes: 10080 });
		await makeLog(task, { userId: "approver", status, createdAt: new Date("2024-01-07T21:00:00.000Z") });
		const result = await getTasksTodoData({
			householdId,
			actingUserId: "doer",
			userId: "doer",
			now: new Date("2024-01-08T23:00:00.000Z"),
			timeZone: "Pacific/Auckland",
		});
		if (status === "APPROVED") expect(result).toEqual([]);
		else
			expect(result).toMatchObject([
				{ id: task.id, state: "awaitingApproval", progress: 1, pendingCompleters: ["Alex"] },
			]);
	},
);

test("rejected and reverted completions do not suppress To do work", async () => {
	const task = await makeTask({ cadenceIntervalMinutes: 10080, cadenceTarget: 2 });
	const createdAt = new Date("2024-01-07T21:00:00.000Z");
	await makeLog(task, { createdAt, status: "REJECTED" });
	await makeLog(task, { createdAt, revertedAt: new Date() });
	await makeLog(task, { createdAt, status: "PENDING" });
	const result = await getTasksTodoData({
		householdId,
		actingUserId: "doer",
		userId: "doer",
		now: new Date("2024-01-08T23:00:00.000Z"),
		timeZone: "Pacific/Auckland",
	});
	expect(result).toMatchObject([{ id: task.id, state: "available", progress: 1, cadenceTarget: 2 }]);
});

test.each(["doer", "approver", "all"])(
	"Tasks filter %s includes Open tasks in To do and filters Done by completer",
	async (userId) => {
		const mine = await makeTask({ cadenceTarget: 2 });
		const theirs = await makeTask({ assignedToId: "approver", cadenceTarget: 2 });
		const open = await makeTask({ assignedToId: null, cadenceTarget: 2 });
		const now = new Date("2024-01-08T23:00:00.000Z");
		const myLog = await makeLog(theirs, { createdAt: now });
		const theirLog = await makeLog(mine, { userId: "approver", createdAt: now, status: "PENDING" });
		const openLog = await makeLog(open, { userId: "approver", createdAt: now });
		const result = await getWeekViewData({
			householdId,
			userId,
			range: {
				start: new Date("2024-01-07T11:00:00.000Z"),
				end: new Date("2024-01-14T11:00:00.000Z"),
				labelKey: "calendarWeek",
			},
			timeZone: "Pacific/Auckland",
			dateFormat: "DMY",
			timeFormat: "H24",
		});
		const todos = await getTasksTodoData({
			householdId,
			actingUserId: "doer",
			userId,
			now,
			timeZone: "Pacific/Auckland",
		});
		const done = result.timeline.filter((entry) => entry.type === "completed");
		const expectedTaskIds =
			userId === "all" ? [mine.id, theirs.id, open.id] : [userId === "doer" ? mine.id : theirs.id, open.id];
		const expectedLogIds =
			userId === "all"
				? [myLog.id, theirLog.id, openLog.id]
				: userId === "doer"
					? [myLog.id]
					: [theirLog.id, openLog.id];
		expect(todos.map((entry) => entry.id).sort()).toEqual(expectedTaskIds.sort());
		expect(done.map((entry) => entry.id).sort()).toEqual(expectedLogIds.sort());
		if (userId !== "all")
			expect(todos.find((entry) => entry.id !== open.id)).toMatchObject({
				group: "mine",
				assignedToOther: userId !== "doer",
			});
		// Other members' completions still consume capacity when their logs are filtered out.
		expect(todos.every((entry) => entry.progress === 1 && entry.state === "available")).toBe(true);
		expect(todos.find((entry) => entry.id === open.id)?.group).toBe("open");
		if (userId === "all") {
			expect(todos.find((entry) => entry.id === mine.id)).toMatchObject({ group: "mine", assigneeLabel: "Sam" });
			expect(todos.find((entry) => entry.id === theirs.id)?.group).toBe("others");
			expect(done.find((entry) => entry.id === myLog.id)).toMatchObject({
				assignedTo: { id: "approver", name: "Alex" },
				completedBy: { id: "doer", name: "Sam" },
			});
			expect(done.find((entry) => entry.id === openLog.id)).toMatchObject({
				assignedTo: null,
				completedBy: { id: "approver", name: "Alex" },
			});
		}
	},
);

test("Done includes ad-hoc PRESET and TIMED completions with the same range/status rules", async () => {
	const now = new Date("2024-01-08T23:00:00.000Z");
	const quickLog = (data: Partial<Prisma.PointLogUncheckedCreateInput>) =>
		prisma.pointLog.create({
			data: {
				householdId,
				userId: "doer",
				description: "Quick completion",
				points: 3,
				kind: "PRESET",
				status: "APPROVED",
				createdAt: now,
				...data,
			},
		});
	const preset = await quickLog({});
	const timed = await quickLog({ kind: "TIMED", status: "PENDING" });
	await quickLog({ status: "REJECTED" });
	await quickLog({ revertedAt: now });
	await quickLog({ kind: "REWARD" });
	await quickLog({ createdAt: new Date("2024-01-07T10:59:59.999Z") });
	await quickLog({ createdAt: new Date("2024-01-14T11:00:00.000Z") });
	await quickLog({ userId: "approver" });
	const result = await getWeekViewData({
		householdId,
		userId: "doer",
		timeZone: "Pacific/Auckland",
		dateFormat: "DMY",
		timeFormat: "H24",
		range: {
			start: new Date("2024-01-07T11:00:00.000Z"),
			end: new Date("2024-01-14T11:00:00.000Z"),
			labelKey: "calendarWeek",
		},
	});
	expect(result.timeline.map((entry) => entry.id).sort()).toEqual([preset.id, timed.id].sort());
	expect(result.timeline.every((entry) => entry.assignedTaskId === null)).toBe(true);
	expect(result).toMatchObject({ completedCount: 2, pendingCount: 1, approvedPoints: 3 });
});

test("retains membership and household checks inside the write transaction", async () => {
	const task = await makeTask();
	await expect(
		assignedTasksRouter.createCaller(context("outsider")).complete({ householdId, id: task.id }),
	).rejects.toMatchObject({ code: "FORBIDDEN" });
	await expect(
		assignedTasksRouter
			.createCaller(context("approver", "other-house"))
			.update({ householdId: "other-house", id: task.id, isRecurring: false }),
	).rejects.toMatchObject({ code: "NOT_FOUND" });
	const log = await makeLog(task, { status: "PENDING" });
	await expect(ownLogs.updateStatus({ id: log.id, action: "approve" })).rejects.toMatchObject({ code: "FORBIDDEN" });
	await expect(
		logsRouter.createCaller(context("outsider")).updateStatus({ id: log.id, action: "approve" }),
	).rejects.toMatchObject({ code: "NOT_FOUND" });
	expect((await prisma.pointLog.findUniqueOrThrow({ where: { id: log.id } })).status).toBe("PENDING");
});

test.each([
	{ override: "SKIP" as const, requiresApprovalDefault: true, expected: "APPROVED" },
	{ override: null, requiresApprovalDefault: true, expected: "PENDING" },
	{ override: null, requiresApprovalDefault: false, expected: "APPROVED" },
])(
	"preserves approval settings on atomic completion: $override / $requiresApprovalDefault",
	async ({ override, requiresApprovalDefault, expected }) => {
		await prisma.presetTask.update({ where: { id: "preset" }, data: { approvalOverride: override } });
		await prisma.householdMember.update({
			where: { householdId_userId: { householdId, userId: "doer" } },
			data: { requiresApprovalDefault },
		});
		const task = await makeTask({ isRecurring: false });
		const result = await complete.complete({ householdId, id: task.id });
		expect(result.entry.status).toBe(expected);
		expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe(
			expected === "APPROVED" ? "COMPLETED" : "ACTIVE",
		);
	},
);

test("serializes approval and rejection of the same pending completion", async () => {
	const task = await makeTask({ isRecurring: false });
	const log = await makeLog(task, { status: "PENDING" });
	const attempts = await Promise.allSettled([
		approval.updateStatus({ id: log.id, action: "approve" }),
		approval.updateStatus({ id: log.id, action: "reject" }),
	]);
	expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
	const savedLog = await prisma.pointLog.findUniqueOrThrow({ where: { id: log.id } });
	const savedTask = await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } });
	expect(savedTask.status).toBe(savedLog.status === "APPROVED" ? "COMPLETED" : "ACTIVE");
});

test("a non-assignee member completes using their own points and approval default", async () => {
	await prisma.presetTask.update({ where: { id: "preset" }, data: { approvalOverride: null } });
	await prisma.householdMember.update({
		where: { householdId_userId: { householdId, userId: "doer" } },
		data: { requiresApprovalDefault: true },
	});
	const task = await makeTask({ assignedToId: "approver", isRecurring: false });
	const { entry } = await complete.complete({ householdId, id: task.id });
	expect(entry).toMatchObject({ userId: "doer", assignedTaskId: task.id, points: 3, status: "PENDING" });
	expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: entry.id } })).toEqual(entry);
	expect(broadcastPush).not.toHaveBeenCalled();
});

test("an Open task can be completed", async () => {
	const task = await makeTask({ assignedToId: null });
	await expect(complete.complete({ householdId, id: task.id })).resolves.toMatchObject({
		entry: { userId: "doer", assignedTaskId: task.id },
	});
});

test.each(["REQUIRE", "SKIP"] as const)("another member's %s completion consumes task capacity", async (override) => {
	await prisma.presetTask.update({ where: { id: "preset" }, data: { approvalOverride: override } });
	const task = await makeTask();
	const { entry } = await manage.complete({ householdId, id: task.id });
	expect(entry).toMatchObject({ userId: "approver", status: override === "REQUIRE" ? "PENDING" : "APPROVED" });
	await expect(complete.complete({ householdId, id: task.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
	expect(await qualifyingCount(task.id)).toBe(1);
});

test("creates Open tasks, reassigns and unassigns without changing omitted assignees", async () => {
	const input = { householdId, presetId: "preset", cadenceTarget: 1, cadenceIntervalMinutes: 1440, isRecurring: true };
	for (const assignment of [{ assigneeId: null }, {}]) {
		const { assignedTask } = await manage.create({ ...input, ...assignment });
		expect(assignedTask).toMatchObject({ assignedToId: null, assignedById: "approver" });
	}
	const { assignedTask: task } = await manage.create({ ...input, assigneeId: "doer" });
	expect(task.assignedToId).toBe("doer");
	await expect(manage.update({ householdId, id: task.id, assigneeId: "approver" })).resolves.toMatchObject({
		assignedTask: { assignedToId: "approver" },
	});
	await expect(manage.update({ householdId, id: task.id, cadenceTarget: 2 })).resolves.toMatchObject({
		assignedTask: { assignedToId: "approver" },
	});
	await expect(manage.update({ householdId, id: task.id, assigneeId: null })).resolves.toMatchObject({
		assignedTask: { assignedToId: null },
	});
	await expect(manage.update({ householdId, id: task.id, assigneeId: "doer" })).resolves.toMatchObject({
		assignedTask: { assignedToId: "doer" },
	});
	await expect(manage.update({ householdId, id: task.id, assigneeId: "outsider" })).rejects.toMatchObject({
		code: "BAD_REQUEST",
	});
	expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).assignedToId).toBe("doer");
	await expect(manage.create({ ...input, assigneeId: "outsider" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

test("rejects personal presets for new tasks while retaining existing task completions", async () => {
	await prisma.presetTask.update({ where: { id: "preset" }, data: { isShared: false } });
	await expect(
		manage.create({
			householdId,
			presetId: "preset",
			assigneeId: null,
			cadenceTarget: 1,
			cadenceIntervalMinutes: 1440,
			isRecurring: false,
		}),
	).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Only shared tasks can be added to the list" });
	const task = await makeTask();
	await expect(manage.complete({ householdId, id: task.id })).resolves.toMatchObject({ entry: { userId: "approver" } });
});

test("blocks un-sharing while active tasks use a preset and returns only household active usage", async () => {
	const assigned = await makeTask();
	const open = await makeTask({ assignedToId: null });
	await makeTask({ status: "COMPLETED" });
	await expect(presets.update({ householdId, id: "preset", isShared: false })).rejects.toMatchObject({
		code: "BAD_REQUEST",
		message: "Cannot make this task personal while it is on the household task list",
	});
	expect((await prisma.presetTask.findUniqueOrThrow({ where: { id: "preset" } })).isShared).toBe(true);
	const { tasks } = await presets.usage({ householdId, id: "preset" });
	expect(tasks).toHaveLength(2);
	expect(tasks).toEqual(
		expect.arrayContaining([
			{ id: assigned.id, preset: { label: "Vacuum" }, assignedTo: { name: "Sam", email: null } },
			{ id: open.id, preset: { label: "Vacuum" }, assignedTo: null },
		]),
	);
	await expect(
		presetsRouter.createCaller(context("approver", "other-house")).usage({ householdId: "other-house", id: "preset" }),
	).resolves.toEqual({ tasks: [] });
	await prisma.assignedTask.updateMany({ data: { status: "COMPLETED" } });
	await expect(presets.update({ householdId, id: "preset", isShared: false })).resolves.toMatchObject({
		preset: { isShared: false },
	});
});

test("deleting an assignee unassigns tasks and deleting their creator retains them", async () => {
	// Keep household/preset ownership separate: their existing cascades still apply.
	const task = await makeTask({ assignedById: "outsider" });
	const log = await makeLog(task, { userId: "approver" });
	await prisma.user.delete({ where: { id: "doer" } });
	expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
		assignedToId: null,
		assignedById: "outsider",
	});
	await prisma.user.delete({ where: { id: "outsider" } });
	expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
		assignedToId: null,
		assignedById: null,
	});
	expect((await prisma.pointLog.findUniqueOrThrow({ where: { id: log.id } })).assignedTaskId).toBe(task.id);
});

test.each([
	{ assigneeId: "doer", override: "REQUIRE", body: "Alex completed Sam's Vacuum, awaiting approval" },
	{ assigneeId: "doer", override: "SKIP", body: "Alex completed Sam's Vacuum" },
	{ assigneeId: "approver", override: "REQUIRE", body: "Alex completed Vacuum, awaiting approval" },
	{ assigneeId: "approver", override: "SKIP", body: "Alex completed Vacuum" },
	{ assigneeId: null, override: "REQUIRE", body: "Alex completed Vacuum, awaiting approval" },
	{ assigneeId: null, override: "SKIP", body: "Alex completed Vacuum" },
] as const)("pushes after commit: $body", async ({ assigneeId, override, body }) => {
	jest.mocked(isPushConfigured).mockReturnValue(true);
	await prisma.presetTask.update({ where: { id: "preset" }, data: { approvalOverride: override } });
	const task = await makeTask({ assignedToId: assigneeId, isRecurring: false });
	let committedState: { count: number; status: string } | undefined;
	jest.mocked(broadcastPush).mockImplementationOnce(async () => {
		// A separate connection observes the completed transaction before delivery.
		const { PrismaClient } = jest.requireActual<typeof import("@prisma/client")>("@prisma/client");
		const { PrismaBetterSqlite3 } = jest.requireActual<typeof import("@prisma/adapter-better-sqlite3")>(
			"@prisma/adapter-better-sqlite3",
		);
		const reader = new PrismaClient({
			adapter: new PrismaBetterSqlite3({ url: `file:${path.join(directory, "test.db")}` }),
		});
		try {
			committedState = {
				count: await reader.pointLog.count({ where: { assignedTaskId: task.id } }),
				status: (await reader.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).status,
			};
		} finally {
			await reader.$disconnect();
		}
		return { sent: 1, removed: 0 };
	});
	await manage.complete({ householdId, id: task.id });
	expect(committedState).toEqual({ count: 1, status: override === "SKIP" ? "COMPLETED" : "ACTIVE" });
	expect(broadcastPush).toHaveBeenCalledWith(expect.objectContaining({ title: "Task completed", body }), {
		householdId,
		excludeUserId: "approver",
		householdActivity: true,
	});
	await expect(manage.complete({ householdId, id: task.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
	expect(broadcastPush).toHaveBeenCalledTimes(1);
});

test("push errors do not undo or fail a committed completion", async () => {
	jest.mocked(isPushConfigured).mockReturnValue(true);
	const error = new Error("Delivery failed");
	jest.mocked(broadcastPush).mockRejectedValueOnce(error);
	const logged = jest.spyOn(console, "error").mockImplementation(() => {});
	try {
		const task = await makeTask();
		await expect(manage.complete({ householdId, id: task.id })).resolves.toMatchObject({
			entry: { userId: "approver" },
		});
		expect(await qualifyingCount(task.id)).toBe(1);
		expect(logged).toHaveBeenCalledWith("[push] notify failed", error);
	} finally {
		logged.mockRestore();
	}
});

test("dashboard loads every active household task and counts only household task logs since the local Monday", async () => {
	const mine = await makeTask();
	const other = await makeTask({ assignedToId: "approver" });
	const open = await makeTask({ assignedToId: null });
	await prisma.presetTask.update({ where: { id: "preset" }, data: { isShared: false } });
	const weekStart = getStartOfWeekInTimeZone(new Date(), "Pacific/Auckland");
	const unlinked = { assignedTaskId: null, createdAt: weekStart };
	await makeLog(mine, { ...unlinked, status: "PENDING", userId: "approver" });
	await makeLog(mine, { ...unlinked, status: "APPROVED", kind: "TIMED" });
	await makeLog(mine, { ...unlinked, createdAt: new Date(weekStart.getTime() - 1) });
	await makeLog(mine, { ...unlinked, revertedAt: new Date() });
	await makeLog(mine, { ...unlinked, status: "REJECTED" });
	await makeLog(mine, { ...unlinked, kind: "REWARD" });
	await prisma.household.create({ data: { id: "other-house", name: "Other", createdById: "outsider" } });
	await makeLog(mine, { ...unlinked, householdId: "other-house", presetId: null, userId: "outsider" });

	const dashboard = await getDashboardData("doer", householdId);
	expect(dashboard.householdDoneThisWeek).toBe(2);
	expect(dashboard.hasActiveAssignedTasks).toBe(true);
	expect(dashboard.assignedTasks).toHaveLength(3);
	expect(dashboard.assignedTasks).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: mine.id, group: "mine", assigneeLabel: "Sam" }),
			expect.objectContaining({ id: other.id, group: "others", assigneeLabel: "Alex" }),
			expect.objectContaining({ id: open.id, group: "open", assigneeLabel: null }),
		]),
	);
});

test("removing archives a task, excludes current usage, and preserves Done provenance and weekly counts", async () => {
	const task = await makeTask({ cadenceTarget: 2 });
	const log = await makeLog(task);
	await expect(manage.delete({ householdId, id: task.id })).resolves.toEqual({ ok: true });
	const saved = await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } });
	expect(saved.archivedAt).toBeInstanceOf(Date);
	expect((await prisma.pointLog.findUniqueOrThrow({ where: { id: log.id } })).assignedTaskId).toBe(task.id);
	const query = { householdId, userId: "all", timeZone: "Pacific/Auckland" };
	expect(await getTasksTodoData({ ...query, actingUserId: "approver" })).toEqual([]);
	expect((await getTasksManageData({ ...query, userId: "approver" })).tasks).toEqual([]);
	const dashboard = await getDashboardData("doer", householdId);
	expect(dashboard.assignedTasks).toEqual([]);
	expect(dashboard.hasActiveAssignedTasks).toBe(false);
	expect(dashboard.householdDoneThisWeek).toBe(1);
	expect(await presets.usage({ householdId, id: "preset" })).toEqual({ tasks: [] });
	await expect(presets.update({ householdId, id: "preset", isShared: false })).resolves.toMatchObject({
		preset: { isShared: false },
	});
	const done = await getWeekViewData({
		...query,
		range: {
			start: new Date(log.createdAt.getTime() - 1),
			end: new Date(log.createdAt.getTime() + 1),
			labelKey: "calendarWeek",
		},
		dateFormat: "DMY",
		timeFormat: "H24",
	});
	expect(done.timeline).toMatchObject([
		{
			id: log.id,
			description: "Vacuum",
			assignedTaskId: task.id,
			assignedTo: { id: "doer", name: "Sam" },
		},
	]);
});

test("archived tasks reject completion, edits and repeated removal", async () => {
	const task = await makeTask();
	await manage.delete({ householdId, id: task.id });
	await expect(complete.complete({ householdId, id: task.id })).rejects.toMatchObject({
		code: "NOT_FOUND",
		message: "Task not found",
	});
	await expect(manage.update({ householdId, id: task.id, cadenceTarget: 3 })).rejects.toMatchObject({
		code: "NOT_FOUND",
		message: "Task not found",
	});
	await expect(manage.delete({ householdId, id: task.id })).rejects.toMatchObject({
		code: "NOT_FOUND",
		message: "Task not found",
	});
	expect(await prisma.pointLog.count()).toBe(0);
});

test.each(["approve", "reject", "revert"] as const)(
	"%s on an archived task's pending log keeps it archived",
	async (action) => {
		const task = await makeTask({ isRecurring: false });
		const log = await makeLog(task, { status: "PENDING" });
		await manage.delete({ householdId, id: task.id });
		const archived = await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } });
		await approval.updateStatus({ id: log.id, action });
		if (action === "reject") {
			await ownLogs.updateStatus({ id: log.id, action: "resubmit" });
			await approval.updateStatus({ id: log.id, action: "approve" });
		}
		if (action !== "revert") await ownLogs.updateStatus({ id: log.id, action: "revert" });
		expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).archivedAt).toEqual(
			archived.archivedAt,
		);
		expect((await getDashboardData("doer", householdId)).hasActiveAssignedTasks).toBe(false);
		expect((await prisma.pointLog.findUniqueOrThrow({ where: { id: log.id } })).assignedTaskId).toBe(task.id);
	},
);

const quickLog = () => ownLogs.create({ householdId, type: "preset", presetId: "preset" });

test("Quick log uses the same completion fields and approval override as To do", async () => {
	const task = await makeTask({ cadenceTarget: 2 });
	const tapped = await quickLog();
	const completed = await complete.complete({ householdId, id: task.id });
	expect(tapped.countedTowards).toEqual({ id: task.id, label: "Vacuum", assigneeName: null });
	for (const key of ["points", "status", "assignedTaskId", "duration", "presetId", "kind", "description"] as const) {
		expect(tapped.entry[key]).toEqual(completed.entry[key]);
	}
	expect(tapped.entry.status).toBe("PENDING");
});

test("Quick log prioritizes own, then Open, before another member's task", async () => {
	const other = await makeTask({ assignedToId: "approver" });
	const open = await makeTask({ assignedToId: null });
	const mine = await makeTask();
	const first = await quickLog();
	const second = await quickLog();
	expect(first).toMatchObject({ entry: { assignedTaskId: mine.id } });
	expect(second).toMatchObject({ entry: { assignedTaskId: open.id } });
	expect(await quickLog()).toMatchObject({
		entry: { assignedTaskId: other.id },
		countedTowards: { assigneeName: "Alex" },
	});
	expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: null }, countedTowards: null });
});

test("Quick log chooses the oldest Open task, breaking ties by id", async () => {
	// The later-assigned task has the smallest id, so only assignedAt ordering can pick "a".
	await makeTask({ id: "0", assignedToId: null, assignedAt: new Date("2024-02-01") });
	await makeTask({ id: "b", assignedToId: null });
	const first = await makeTask({ id: "a", assignedToId: null });
	expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: first.id } });
});

test("Quick log tiers outrank age, and a full own task falls through to Open", async () => {
	const open = await makeTask({ assignedToId: null, assignedAt: new Date("2023-01-01") });
	const mine = await makeTask({ assignedAt: new Date("2024-01-01") });
	expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: mine.id } });
	expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: open.id } });
});

test("another member's match writes a linked log and names the assignee in the push", async () => {
	const task = await makeTask({ assignedToId: "approver" });
	jest.mocked(isPushConfigured).mockReturnValue(true);
	expect(await quickLog()).toMatchObject({
		entry: { assignedTaskId: task.id },
		countedTowards: { assigneeName: "Alex" },
	});
	expect(await prisma.pointLog.count()).toBe(1);
	expect(broadcastPush).toHaveBeenCalledWith(
		expect.objectContaining({ body: expect.stringContaining("Alex's Vacuum") }),
		{ householdId, excludeUserId: "doer", householdActivity: true },
	);
});

test("pending Quick log on another member's task holds capacity until rejected", async () => {
	const task = await makeTask({ assignedToId: "approver" });
	const first = await quickLog();
	expect(first.entry).toMatchObject({ assignedTaskId: task.id, status: "PENDING" });
	expect(await quickLog()).toMatchObject({ countedTowards: null, entry: { assignedTaskId: null } });
	await approval.updateStatus({ id: first.entry.id, action: "reject" });
	expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: task.id, status: "PENDING" } });
});

test.each(["APPROVED", "PENDING", "archived", "COMPLETED", "future"] as const)(
	"Quick log falls back to extra for a %s task",
	async (state) => {
		const task = await makeTask({
			...(state === "archived" ? { archivedAt: new Date() } : {}),
			...(state === "COMPLETED" ? { status: "COMPLETED" } : {}),
			...(state === "future" ? { assignedAt: new Date("2099-01-01") } : {}),
		});
		if (state === "APPROVED" || state === "PENDING") await makeLog(task, { status: state });
		expect(await quickLog()).toMatchObject({
			entry: { assignedTaskId: null },
			countedTowards: null,
		});
	},
);

test("concurrent Quick logs both succeed but only one fills the listed task", async () => {
	const task = await makeTask();
	const results = await Promise.all([quickLog(), quickLog()]);
	expect(results.filter((result) => result.entry.assignedTaskId === task.id)).toHaveLength(1);
	expect(await qualifyingCount(task.id)).toBe(1);
	expect(await prisma.pointLog.count()).toBe(2);
});

test("Quick log and To do serialize their capacity checks", async () => {
	const task = await makeTask();
	await Promise.allSettled([quickLog(), complete.complete({ householdId, id: task.id })]);
	expect(await qualifyingCount(task.id)).toBe(1);
});

test("approved one-off Quick log completes, undo reopens, and the next tap matches", async () => {
	await prisma.presetTask.update({ where: { id: "preset" }, data: { approvalOverride: "SKIP" } });
	const task = await makeTask({ isRecurring: false });
	const result = await quickLog();
	expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("COMPLETED");
	await ownLogs.updateStatus({ id: result.entry.id, action: "revert" });
	expect((await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("ACTIVE");
	expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: task.id } });
});

test("personal presets, timed work, and built-in preset keys never match", async () => {
	const task = await makeTask();
	await prisma.presetTask.update({ where: { id: "preset" }, data: { isShared: false, createdById: "doer" } });
	expect(await quickLog()).toMatchObject({ countedTowards: null, entry: { assignedTaskId: null } });
	expect(await ownLogs.create({ householdId, type: "timed", bucket: "QUICK", description: "Vacuum" })).toMatchObject({
		countedTowards: null,
		entry: { assignedTaskId: null },
	});
	const { PRESET_TASKS } = await import("@/lib/points");
	expect(await ownLogs.create({ householdId, type: "preset", presetKey: PRESET_TASKS[0].key })).toMatchObject({
		countedTowards: null,
		entry: { assignedTaskId: null },
	});
	expect(await qualifyingCount(task.id)).toBe(0);
});

test.each([false, true])("Quick log pushes after commit and tolerates push failure (%s)", async (fail) => {
	const task = await makeTask();
	jest.mocked(isPushConfigured).mockReturnValue(true);
	let committedCount: number | undefined;
	jest.mocked(broadcastPush).mockImplementation(async () => {
		const { PrismaClient } = jest.requireActual<typeof import("@prisma/client")>("@prisma/client");
		const { PrismaBetterSqlite3 } = jest.requireActual<typeof import("@prisma/adapter-better-sqlite3")>(
			"@prisma/adapter-better-sqlite3",
		);
		const reader = new PrismaClient({
			adapter: new PrismaBetterSqlite3({ url: `file:${path.join(directory, "test.db")}` }),
		});
		try {
			committedCount = await reader.pointLog.count({ where: { assignedTaskId: task.id } });
		} finally {
			await reader.$disconnect();
		}
		if (fail) throw new Error("Push unavailable");
		return { sent: 1, removed: 0 };
	});
	const error = jest.spyOn(console, "error").mockImplementation(() => {});
	try {
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: task.id } });
		expect(committedCount).toBe(1);
		expect(broadcastPush).toHaveBeenCalledWith(expect.objectContaining({ title: "Task completed" }), {
			householdId,
			excludeUserId: "doer",
			householdActivity: true,
		});
		if (fail) expect(error).toHaveBeenCalledWith("[push] notify failed", expect.any(Error));
	} finally {
		error.mockRestore();
	}
});

test("archiving a Quick log item preserves provenance and archives tasks of every status", async () => {
	const active = await makeTask();
	const completed = await makeTask({ isRecurring: false, status: "COMPLETED" });
	const log = await makeLog(active);
	await makeLog(completed);
	await prisma.presetTaskOrder.create({ data: { householdId, userId: "approver", presetId: "preset", sortOrder: 0 } });
	await presets.delete({ householdId, id: "preset" });
	const item = await prisma.presetTask.findUniqueOrThrow({ where: { id: "preset" } });
	expect(item.archivedAt).toBeInstanceOf(Date);
	for (const id of [active.id, completed.id]) {
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id } })).toMatchObject({
			archivedAt: item.archivedAt,
		});
	}
	expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: log.id } })).toMatchObject({
		presetId: "preset",
		assignedTaskId: active.id,
	});
	expect(await prisma.presetTaskOrder.count()).toBe(0);
	expect(await presets.list({ householdId })).toEqual({ presets: [] });
	const dashboard = await getDashboardData("doer", householdId);
	expect(dashboard).toMatchObject({ presets: [], assignedTasks: [], hasActiveAssignedTasks: false });
	expect(await getTasksManageData({ householdId, userId: "approver", timeZone: "Pacific/Auckland" })).toMatchObject({
		presets: [],
		tasks: [],
	});
	const done = await getWeekViewData({
		householdId,
		userId: "all",
		timeZone: "Pacific/Auckland",
		range: { start: new Date(log.createdAt.getTime() - 1), end: new Date(Date.now() + 1000), labelKey: "calendarWeek" },
		dateFormat: "DMY",
		timeFormat: "H24",
	});
	expect(done.timeline).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				id: log.id,
				assignedTaskId: active.id,
				assignedTo: expect.objectContaining({ id: "doer" }),
			}),
		]),
	);
});

test("archived items reject stale taps, creates, edits, deletes and reorder", async () => {
	await presets.delete({ householdId, id: "preset" });
	await expect(quickLog()).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Unknown quick log task" });
	await expect(
		manage.create({
			householdId,
			presetId: "preset",
			assigneeId: "doer",
			cadenceTarget: 1,
			cadenceIntervalMinutes: 1440,
			isRecurring: true,
		}),
	).rejects.toMatchObject({ code: "BAD_REQUEST" });
	await expect(presets.update({ householdId, id: "preset", label: "New" })).rejects.toMatchObject({
		code: "NOT_FOUND",
	});
	await expect(presets.delete({ householdId, id: "preset" })).rejects.toMatchObject({ code: "NOT_FOUND" });
	await expect(presets.reorder({ householdId, orderedPresetIds: ["preset"] })).rejects.toBeDefined();
	expect(await prisma.pointLog.count()).toBe(0);
	expect(await prisma.assignedTask.count()).toBe(0);
});

test("Undo cannot resurface an archived completed one-off", async () => {
	await prisma.presetTask.update({ where: { id: "preset" }, data: { approvalOverride: "SKIP" } });
	const task = await makeTask({ isRecurring: false });
	const { entry } = await quickLog();
	await presets.delete({ householdId, id: "preset" });
	await ownLogs.updateStatus({ id: entry.id, action: "revert" });
	expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
		status: "ACTIVE",
		archivedAt: expect.any(Date),
	});
	expect((await getDashboardData("doer", householdId)).hasActiveAssignedTasks).toBe(false);
	expect(
		await getTasksTodoData({ householdId, actingUserId: "doer", userId: "all", timeZone: "Pacific/Auckland" }),
	).toEqual([]);
});

test("re-creating a same-named item starts fresh without changing old logs", async () => {
	const old = await quickLog();
	await presets.delete({ householdId, id: "preset" });
	const fresh = await manage.createWithPreset({
		householdId,
		preset: { label: "Vacuum", bucket: "QUICK" },
		assigneeId: "doer",
		cadenceTarget: 1,
		cadenceIntervalMinutes: 1440,
		isRecurring: true,
	});
	expect(fresh.preset.id).not.toBe("preset");
	expect(await prisma.presetTask.findUniqueOrThrow({ where: { id: "preset" } })).toMatchObject({
		archivedAt: expect.any(Date),
	});
	expect(await ownLogs.create({ householdId, type: "preset", presetId: fresh.preset.id })).toMatchObject({
		entry: { assignedTaskId: fresh.assignedTask.id },
	});
	expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: old.entry.id } })).toEqual(old.entry);
});

test("only the creator can archive a Quick log item", async () => {
	await expect(presetsRouter.createCaller(context("doer")).delete({ householdId, id: "preset" })).rejects.toMatchObject(
		{ code: "NOT_FOUND" },
	);
	expect(await prisma.presetTask.findUniqueOrThrow({ where: { id: "preset" } })).toMatchObject({ archivedAt: null });
});

const unarchivedTasksOnArchivedItems = () =>
	prisma.assignedTask.count({ where: { archivedAt: null, preset: { archivedAt: { not: null } } } });

test("a Quick log tap racing an archive keeps its link or is rejected", async () => {
	const task = await makeTask();
	const [tap] = await Promise.allSettled([quickLog(), presets.delete({ householdId, id: "preset" })]);
	expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
		archivedAt: expect.any(Date),
	});
	expect(await unarchivedTasksOnArchivedItems()).toBe(0);
	if (tap.status === "fulfilled") expect(tap.value.entry.assignedTaskId).toBe(task.id);
	else expect(tap.reason).toMatchObject({ code: "BAD_REQUEST" });
});

test("adding a task while its Quick log item is archived never leaves it on an archived item", async () => {
	const [created, archived] = await Promise.allSettled([
		manage.create({
			householdId,
			presetId: "preset",
			assigneeId: "doer",
			cadenceTarget: 1,
			cadenceIntervalMinutes: 1440,
			isRecurring: true,
		}),
		presets.delete({ householdId, id: "preset" }),
	]);
	expect(archived.status).toBe("fulfilled");
	expect(await prisma.presetTask.findUniqueOrThrow({ where: { id: "preset" } })).toMatchObject({
		archivedAt: expect.any(Date),
	});
	expect(await unarchivedTasksOnArchivedItems()).toBe(0);
	if (created.status === "rejected") expect(created.reason).toMatchObject({ code: "BAD_REQUEST" });
});

test("tap Undo frees pending capacity and remains allowed after approval, but excludes other doers", async () => {
	const task = await makeTask();
	const first = await quickLog();
	await ownLogs.updateStatus({ id: first.entry.id, action: "revert" });
	expect(await qualifyingCount(task.id)).toBe(0);
	const second = await quickLog();
	expect(second.entry.assignedTaskId).toBe(task.id);
	await approval.updateStatus({ id: second.entry.id, action: "approve" });
	await prisma.householdMember.create({ data: { householdId, userId: "outsider", role: "DOER" } });
	await expect(
		logsRouter.createCaller(context("outsider")).updateStatus({ id: second.entry.id, action: "revert" }),
	).rejects.toMatchObject({ code: "FORBIDDEN" });
	await ownLogs.updateStatus({ id: second.entry.id, action: "revert" });
	expect(await qualifyingCount(task.id)).toBe(0);
});

const emptyTiming = { at: null, by: null, show: null, expires: null };

const withTaskClock = async (date: string, run: () => Promise<void>, { fakeTimeouts = false } = {}) => {
	jest.useFakeTimers({
		doNotFake: [
			"nextTick",
			"queueMicrotask",
			"setImmediate",
			"clearImmediate",
			...(fakeTimeouts ? [] : (["setTimeout", "clearTimeout"] as const)),
			"setInterval",
			"clearInterval",
			"hrtime",
			"performance",
		],
	});
	jest.setSystemTime(new Date(date));
	try {
		await run();
	} finally {
		jest.useRealTimers();
	}
};

test("Sunday's late completion counts in Sunday Done and cadence, with Monday submission and approval", async () => {
	await withTaskClock("2026-11-29T11:05:00Z", async () => {
		const task = await makeTask({ cadenceIntervalMinutes: 10080 });
		const performedAt = new Date("2026-11-29T10:55:00Z");
		const input = { householdId, id: task.id, performedAt };
		const request = { ...input, expectedTarget: await complete.previewLateCompletion(input) };
		const { entry } = await complete.complete(request);
		expect(entry).toMatchObject({
			status: "PENDING",
			performedAt,
			createdAt: new Date(),
			assignedTaskId: task.id,
		});
		await expect(complete.complete(request)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(
			complete.complete({ ...request, performedAt: new Date("2026-11-29T12:00:00Z") }),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});

		const timeZone = "Pacific/Auckland";
		const readDone = (start: string, end: string) =>
			getWeekViewData({
				householdId,
				userId: "all",
				timeZone,
				dateFormat: "DMY",
				timeFormat: "H24",
				range: { start: new Date(start), end: new Date(end), labelKey: "calendarWeek" },
			});
		expect(await readDone("2026-11-22T11:00:00Z", "2026-11-29T11:00:00Z")).toMatchObject({
			timeline: [{ id: entry.id, occurredAt: performedAt.toISOString(), assignedTaskId: task.id }],
		});
		expect(await readDone("2026-11-29T11:00:00Z", "2026-12-06T11:00:00Z")).toMatchObject({ timeline: [] });
		expect(await ownLogs.getHistory({ householdId })).toMatchObject({
			entries: [{ id: entry.id, createdAt: new Date().toISOString() }],
		});
		expect(await getDashboardData("doer", householdId)).toMatchObject({
			householdDoneThisWeek: 0,
			assignedTasks: [
				{
					id: task.id,
					state: "available",
					progress: 0,
					pendingCompleters: [],
					completedLastCycle: true,
					lastCompletedAt: performedAt.toISOString(),
				},
			],
		});

		const monday = await quickLog();
		expect(monday.entry).toMatchObject({ assignedTaskId: task.id, performedAt: null });
		await approval.updateStatus({ id: entry.id, action: "reject" });
		await ownLogs.updateStatus({ id: entry.id, action: "resubmit" });
		jest.setSystemTime(new Date("2026-11-29T11:15:00Z"));
		await approval.updateStatus({ id: entry.id, action: "approve" });
		expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
			status: "APPROVED",
			performedAt,
			createdAt: entry.createdAt,
			approvedAt: new Date(),
			assignedTaskId: task.id,
		});
		await ownLogs.updateStatus({ id: entry.id, action: "revert" });
		expect(await complete.complete(request)).toMatchObject({ entry: { performedAt, assignedTaskId: task.id } });
	});
});

test("late Quick log materializes overlapping historical positions and locks the selected occurrence's capacity", async () => {
	await withTaskClock("2026-11-24T04:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		const open = await makeTask({ isRecurring: false, assignedToId: null });
		for (const [task, hour] of [
			[source, "18"],
			[open, "19"],
		] as const) {
			await manage.saveTiming({
				householdId,
				id: task.id,
				scope: "series",
				interval: 1440,
				timing: { ...emptyTiming, show: `2026-11-24T${hour}:00` },
			});
		}
		const series = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const where = { occurrenceScheduleId: series.id };
		expect(await prisma.assignedTask.count({ where: { householdId, schedulePosition: 3 } })).toBe(0);

		jest.setSystemTime(new Date("2026-11-29T20:00:00Z"));
		const performedAt = new Date("2026-11-27T07:00:00Z"); // Friday at 20:00 in Auckland.
		const request = { householdId, presetId: source.presetId, performedAt };
		const lookup = await ownLogs.lateQuickLogMatches(request);
		expect(lookup).toMatchObject({ chooseMatch: true });
		const friday = await prisma.assignedTask.findFirstOrThrow({
			where: { ...where, schedulePosition: 3 },
		});
		expect(lookup.matches).toMatchObject([{ id: friday.id, assigneeId: "doer" }, { assigneeId: null }]);
		const log = { ...request, type: "preset" as const };
		await expect(ownLogs.create(log)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		const [expectedTarget] = lookup.matches;
		const stale = { code: "CONFLICT", cause: { appErrorCode: "TASK_OCCURRENCE_CHANGED" } };
		for (const change of [{ assigneeId: null }, { displayAt: null }, { occurrenceDate: "2026-11-26" }]) {
			await expect(ownLogs.create({ ...log, expectedTarget: { ...expectedTarget, ...change } })).rejects.toMatchObject(
				stale,
			);
		}
		expect(await prisma.pointLog.count()).toBe(0);
		expect(await ownLogs.create({ ...log, assignedTaskId: null })).toMatchObject({
			entry: { assignedTaskId: null, performedAt },
		});
		const results = await Promise.allSettled([
			ownLogs.create({ ...log, assignedTaskId: friday.id }),
			ownLogs.create({ ...log, assignedTaskId: friday.id }),
		]);
		expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
		await expect(ownLogs.create({ ...log, expectedTarget })).rejects.toMatchObject(stale);
		const entry = await prisma.pointLog.findFirstOrThrow({ where: { assignedTaskId: friday.id } });
		expect(entry).toMatchObject({ status: "PENDING", performedAt, createdAt: new Date() });

		const at = new Date();
		await refreshHouseholdTaskOccurrences(householdId, at);
		const sunday = await prisma.assignedTask.findFirstOrThrow({ where: { ...where, schedulePosition: 5 } });
		expect(
			await prisma.$transaction(async (tx) => {
				await lockAssignedTask(tx, sunday.id, householdId);
				return hasAssignedTaskCapacity({ tx, task: sunday, householdId, at, timeZone: "Pacific/Auckland" });
			}),
		).toBe(true);
		await approval.updateStatus({ id: entry.id, action: "reject" });
		await ownLogs.updateStatus({ id: entry.id, action: "resubmit" });
		await approval.updateStatus({ id: entry.id, action: "approve" });
		await ownLogs.updateStatus({ id: entry.id, action: "revert" });
		expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
			assignedTaskId: friday.id,
			performedAt,
			revertedAt: at,
		});
	});
});

test("late direct completion credits a unique earlier position in the chosen calendar series", async () => {
	await withTaskClock("2026-11-24T04:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 1440,
			timing: { ...emptyTiming, show: "2026-11-24T18:00" },
		});
		const at = new Date("2026-11-29T06:00:00Z");
		jest.setSystemTime(at);
		await refreshHouseholdTaskOccurrences(householdId, at);
		const where = { occurrenceSchedule: { sourceId: source.id } };
		const current = await prisma.assignedTask.findFirstOrThrow({ where: { ...where, schedulePosition: 5 } });
		const performedAt = new Date("2026-11-28T06:00:00Z");
		const input = { householdId, id: current.id, performedAt };
		expect(await prisma.assignedTask.findFirst({ where: { ...where, schedulePosition: 4 } })).toBeNull();
		const preview = await complete.previewLateCompletion(input);
		const historical = await prisma.assignedTask.findFirstOrThrow({ where: { ...where, schedulePosition: 4 } });
		expect(preview).toMatchObject({ id: historical.id, assigneeId: "doer", assigneeName: "Sam" });
		expect(await prisma.pointLog.count()).toBe(0);

		await prisma.assignedTask.update({ where: { id: historical.id }, data: { assignedToId: null } });
		await expect(complete.complete({ ...input, expectedTarget: preview })).rejects.toMatchObject({
			code: "CONFLICT",
			cause: { appErrorCode: "TASK_OCCURRENCE_CHANGED" },
		});
		expect(await prisma.pointLog.count()).toBe(0);
		const refreshed = await complete.previewLateCompletion(input);
		expect(refreshed).toMatchObject({ id: historical.id, assigneeId: null, assigneeName: null });
		const request = { ...input, expectedTarget: refreshed };
		const { entry } = await complete.complete(request);
		expect(entry).toMatchObject({ assignedTaskId: historical.id, performedAt });
		await expect(complete.complete(request)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(await complete.complete({ householdId, id: current.id })).toMatchObject({
			entry: { assignedTaskId: current.id, performedAt: null },
		});
	});
});

test("late direct completion resolves overlap after checking pending capacity", async () => {
	await withTaskClock("2026-11-24T04:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 1440,
			timing: { ...emptyTiming, show: "2026-11-24T18:00" },
		});
		const occurrenceSchedule = { sourceId: source.id };
		const earlier = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule, schedulePosition: 0 },
		});
		await prisma.assignedTask.update({
			where: { id: earlier.id },
			data: { expiresAt: new Date("2026-11-26T05:00:00Z"), hasExplicitExpiry: true, occurrenceOverridden: true },
		});
		const at = new Date("2026-11-26T06:00:00Z");
		jest.setSystemTime(at);
		await refreshHouseholdTaskOccurrences(householdId, at);
		const current = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule, schedulePosition: 2 },
		});
		const otherHistorical = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule, schedulePosition: 1 },
		});
		const performedAt = new Date("2026-11-25T06:00:00Z");
		const request = { householdId, id: current.id, performedAt };

		await expect(complete.previewLateCompletion(request)).rejects.toMatchObject({
			code: "BAD_REQUEST",
			cause: { appErrorCode: "AMBIGUOUS_TASK_OCCURRENCE" },
		});
		expect(await prisma.pointLog.count()).toBe(0);
		const selected = { ...request, id: earlier.id };
		const selectedPreview = await complete.previewLateCompletion(selected);
		expect(selectedPreview.id).toBe(earlier.id);
		await expect(complete.complete({ ...request, expectedTarget: selectedPreview })).rejects.toMatchObject({
			code: "BAD_REQUEST",
			cause: { appErrorCode: "AMBIGUOUS_TASK_OCCURRENCE" },
		});
		const pending = await complete.complete({ ...selected, expectedTarget: selectedPreview });
		expect(pending.entry).toMatchObject({ status: "PENDING", assignedTaskId: earlier.id });
		await expect(complete.previewLateCompletion(selected)).rejects.toMatchObject({
			code: "BAD_REQUEST",
			cause: { appErrorCode: "TASK_OCCURRENCE_UNAVAILABLE" },
		});
		const preview = await complete.previewLateCompletion(request);
		expect(preview.id).toBe(otherHistorical.id);
		const submit = () => complete.complete({ ...request, expectedTarget: preview });
		const results = await Promise.allSettled([submit(), submit()]);
		expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
		expect(await qualifyingCount(otherHistorical.id)).toBe(1);
		expect(await qualifyingCount(earlier.id)).toBe(1);
		expect(await qualifyingCount(current.id)).toBe(0);

		await ownLogs.updateStatus({ id: pending.entry.id, action: "revert" });
		expect((await complete.previewLateCompletion(request)).id).toBe(earlier.id);
		await expect(submit()).rejects.toMatchObject({
			code: "CONFLICT",
			cause: { appErrorCode: "TASK_OCCURRENCE_CHANGED" },
		});
		expect(await qualifyingCount(earlier.id)).toBe(0);
	});
});

test("fold choices credit different task windows and the server rejects a future choice", async () => {
	await withTaskClock("2026-11-01T05:15:00Z", async () => {
		const timeZone = "America/Havana";
		await prisma.household.update({ where: { id: householdId }, data: { timeZone } });
		const local = "2026-11-01T00:45";
		const options = getPerformedAtOptions(local, timeZone);
		expect(options).toEqual([
			{ at: new Date("2026-11-01T04:45:00Z"), offset: "-04:00" },
			{ at: new Date("2026-11-01T05:45:00Z"), offset: "-05:00" },
		]);
		expect(getPerformedAtOptions("2026-03-08T00:45", timeZone)).toEqual([]);
		const boundary = new Date("2026-11-01T05:00:00Z");
		const first = await makeTask({ isRecurring: false, expiresAt: boundary });
		const second = await makeTask({ isRecurring: false, availableAt: boundary });
		const secondInput = { householdId, id: second.id, performedAt: options[1].at };
		await expect(complete.previewLateCompletion(secondInput)).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: "Choose a time in the past.",
		});
		const firstInput = { householdId, id: first.id, performedAt: options[0].at };
		await expect(
			complete.complete({ ...firstInput, expectedTarget: await complete.previewLateCompletion(firstInput) }),
		).resolves.toMatchObject({
			entry: { assignedTaskId: first.id, performedAt: options[0].at },
		});
		jest.setSystemTime(new Date("2026-11-01T06:00:00Z"));
		await expect(
			complete.complete({ ...secondInput, expectedTarget: await complete.previewLateCompletion(secondInput) }),
		).resolves.toMatchObject({
			entry: { assignedTaskId: second.id, performedAt: options[1].at },
		});
	});
});

test("one-off timing is private to its owner or an approver and only an explicit cutoff ends availability", async () => {
	await withTaskClock("2026-11-24T05:00:00Z", async () => {
		const { assignedTask: task } = await complete.createPersonal({ householdId, presetId: "preset" });
		const change = { householdId, id: task.id, scope: "occurrence" as const };
		await expect(
			complete.saveTiming({
				...change,
				timing: { ...emptyTiming, show: "2026-11-24T18:30", by: "2026-11-24T19:00" },
			}),
		).resolves.toMatchObject({ timing: { dueAt: new Date("2026-11-24T06:00:00Z") } });
		const other = await makeTask({ isRecurring: false, assignedToId: null });
		await expect(complete.saveTiming({ ...change, id: other.id, timing: emptyTiming })).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		await expect(
			complete.saveTiming({
				...change,
				scope: "series",
				interval: 10080,
				timing: { ...emptyTiming, show: "2026-11-24T18:30" },
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(complete.complete(change)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: other.id } });

		jest.setSystemTime(new Date("2026-11-24T06:01:00Z"));
		expect((await getDashboardData("doer", householdId)).assignedTasks.map(({ id }) => id)).toContain(task.id);
		expect(await complete.complete(change)).toMatchObject({ entry: { assignedTaskId: task.id } });

		const expiring = await makeTask({ isRecurring: false, assignedToId: null });
		await manage.saveTiming({
			...change,
			id: expiring.id,
			timing: { ...emptyTiming, by: "2026-11-24T19:00", expires: "2026-11-24T19:00" },
		});
		await expect(complete.complete({ householdId, id: expiring.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: null } });
	});
});

test("converting a timed one-off to a flexible repeat keeps its progress and clears its timing", async () => {
	await withTaskClock("2026-11-24T05:00:00Z", async () => {
		const task = await makeTask({ isRecurring: false });
		const input = { householdId, id: task.id };
		await manage.saveTiming({
			...input,
			scope: "occurrence",
			timing: { show: "2026-11-24T18:30", at: "2026-11-24T18:45", by: "2026-11-24T19:00", expires: "2026-11-24T19:30" },
		});
		await expect(complete.complete(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		jest.setSystemTime(new Date("2026-11-24T05:45:00Z"));
		const { entry } = await complete.complete(input);
		jest.setSystemTime(new Date("2026-11-24T06:31:00Z"));
		await expect(complete.complete(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		const { assignedTask } = await manage.update({
			...input,
			isRecurring: true,
			cadenceIntervalMinutes: 10080,
			cadenceTarget: 2,
		});
		expect(assignedTask).toMatchObject({
			id: task.id,
			availableAt: null,
			intendedAt: null,
			dueAt: null,
			expiresAt: null,
			hasExplicitExpiry: false,
			status: "ACTIVE",
		});
		expect((await getDashboardData("doer", householdId)).assignedTasks).toMatchObject([{ id: task.id, progress: 1 }]);
		await approval.updateStatus({ id: entry.id, action: "approve" });
		expect(await quickLog()).toMatchObject({ entry: { status: "PENDING", assignedTaskId: task.id } });
		await expect(complete.complete(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });

		jest.setSystemTime(new Date("2026-11-29T11:00:00Z")); // Next Monday in Auckland.
		expect(await complete.complete(input)).toMatchObject({ entry: { assignedTaskId: task.id } });
		await manage.delete(input);
		await ownLogs.updateStatus({ id: entry.id, action: "revert" });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
			archivedAt: new Date(),
		});
		expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
			assignedTaskId: task.id,
		});
	});
});

test("an unchanged series save is a no-op and a time edit on February 28 keeps the monthly anchor", async () => {
	await withTaskClock("2026-01-30T00:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		const input = { householdId, id: source.id };
		const edit = { ...input, scope: "series" as const, interval: 43200 as const };
		await manage.saveTiming({
			...edit,
			timing: { ...emptyTiming, show: "2026-01-31T18:00", by: "2026-02-01T07:00" },
		});
		jest.setSystemTime(new Date("2026-02-01T00:00:00Z"));
		const { series } = await manage.timingDetails(input);
		if (!series) throw new Error("Expected calendar series details");
		expect(series).toMatchObject({ position: 1, local: { show: "2026-02-28T18:00", by: "2026-03-01T07:00" } });
		const versions = () =>
			prisma.taskScheduleVersion.findMany({
				where: { schedule: { sourceId: source.id } },
				orderBy: { firstPosition: "asc" },
			});
		const before = await versions();
		await manage.saveTiming({ ...edit, position: series.position, timing: series.local });
		expect(await versions()).toEqual(before);

		const revised = {
			...edit,
			position: series.position,
			timing: { ...series.local, show: "2026-02-28T19:00", by: "2026-03-01T08:00" },
		};
		const expected = {
			timing: { position: 1, availableAt: new Date("2026-02-28T06:00:00Z"), dueAt: new Date("2026-02-28T19:00:00Z") },
			following: {
				position: 2,
				availableAt: new Date("2026-03-31T06:00:00Z"),
				dueAt: new Date("2026-03-31T19:00:00Z"),
			},
		};
		expect(await manage.previewTiming(revised)).toMatchObject(expected);
		expect(await versions()).toEqual(before);
		expect(await manage.saveTiming(revised)).toMatchObject(expected);
		expect(await versions()).toMatchObject([
			before[0],
			{ firstPosition: 1, anchorPosition: 0, opensLocal: "2026-01-31T19:00", dueLocal: "2026-02-01T08:00" },
		]);
		expect((await manage.timingDetails(input)).series).toMatchObject(expected);
	});
});

test("series previews use actual upcoming windows while edits use the canonical position", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		const input = { householdId, id: source.id };
		const edit = { ...input, scope: "series" as const, interval: 10080 as const };
		const timing = { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" };
		await manage.saveTiming({ ...edit, timing });
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrence = (schedulePosition: number) =>
			prisma.assignedTask.findUniqueOrThrow({
				where: { occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: schedule.id, schedulePosition } },
			});
		const [first, second] = await Promise.all([occurrence(0), occurrence(1)]);
		await manage.saveTiming({
			householdId,
			id: first.id,
			scope: "occurrence",
			timing: { ...emptyTiming, show: "2026-12-10T18:00", by: "2026-12-11T07:00", expires: "2026-12-11T08:00" },
		});
		expect((await manage.timingDetails(input)).series).toMatchObject({
			position: 0,
			local: timing,
			timing: { position: 1, availableAt: second.availableAt },
		});
		await manage.skipOccurrence({ householdId, id: second.id });
		expect((await manage.timingDetails(input)).series).toMatchObject({ position: 0, timing: { position: 2 } });
		const third = await occurrence(2);
		await manage.saveTiming({ householdId, id: third.id, scope: "occurrence", timing });
		jest.setSystemTime(new Date("2026-11-24T06:00:00Z"));
		const { entry } = await complete.complete({ householdId, id: third.id });
		expect(entry.status).toBe("PENDING");

		// A clock rewind makes the moved opening future again. The pending completion still consumes that occurrence.
		jest.setSystemTime(new Date("2026-11-23T21:00:00Z"));
		const moved = {
			position: 0,
			availableAt: new Date("2026-12-10T05:00:00Z"),
			dueAt: new Date("2026-12-10T18:00:00Z"),
			expiresAt: new Date("2026-12-10T19:00:00Z"),
		};
		expect((await manage.timingDetails(input)).series).toMatchObject({
			position: 0,
			local: timing,
			timing: moved,
			following: { position: 3, dueAt: new Date("2026-12-15T18:00:00Z") },
		});
		jest.setSystemTime(new Date("2026-11-25T00:00:00Z"));
		const revised = {
			...edit,
			position: 1,
			timing: { ...emptyTiming, show: "2026-12-01T19:00", by: "2026-12-02T08:00" },
		};
		const projected = { timing: moved, following: { position: 3, dueAt: new Date("2026-12-15T19:00:00Z") } };
		expect(await manage.previewTiming(revised)).toMatchObject(projected);
		expect(await manage.saveTiming(revised)).toMatchObject(projected);
		expect((await manage.timingDetails(input)).series).toMatchObject({
			...projected,
			position: 1,
			local: revised.timing,
		});
		expect(await occurrence(0)).toMatchObject({
			id: first.id,
			availableAt: moved.availableAt,
			occurrenceOverridden: true,
		});
		expect(await occurrence(1)).toMatchObject({
			id: second.id,
			availableAt: second.availableAt,
			skippedAt: expect.any(Date),
		});
		expect(await occurrence(2)).toMatchObject({ id: third.id, availableAt: new Date("2026-11-24T05:00:00Z") });
		expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
			assignedTaskId: third.id,
		});
	});
});

test("saving an unchanged occurrence across a DST gap keeps its persisted window and series behavior", async () => {
	await withTaskClock("2026-09-26T10:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		const seriesEdit = {
			householdId,
			id: source.id,
			scope: "series" as const,
			interval: 1440 as const,
			timing: { ...emptyTiming, show: "2026-09-27T02:30" },
		};
		await manage.saveTiming(seriesEdit);
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const first = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceScheduleId: schedule.id, schedulePosition: 0 },
		});
		expect(first).toMatchObject({
			availableAt: new Date("2026-09-26T14:00:00Z"),
			expiresAt: new Date("2026-09-27T13:30:00Z"),
		});
		const { occurrence } = await manage.timingDetails({ householdId, id: first.id });
		if (!occurrence) throw new Error("Expected an occurrence timing form");
		const sameEdit = { householdId, id: first.id, scope: "occurrence" as const, timing: occurrence.local };
		expect(await manage.previewTiming(sameEdit)).toMatchObject({ timing: occurrence.timing });
		expect(await manage.saveTiming(sameEdit)).toMatchObject({ timing: occurrence.timing });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({
			expiresAt: first.expiresAt,
			occurrenceOverridden: false,
		});

		await manage.saveTiming({
			...seriesEdit,
			position: 0,
			timing: { ...emptyTiming, show: "2026-09-27T04:00" },
		});
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({
			availableAt: new Date("2026-09-26T15:00:00Z"),
			occurrenceOverridden: false,
		});
	});
});

test("an earlier series opening closes the open predecessor and Quick log credits the new pickup", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: null });
		const seriesEdit = {
			householdId,
			id: source.id,
			scope: "series" as const,
			interval: 10080 as const,
			timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
		};
		await manage.saveTiming(seriesEdit);
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrenceAt = (schedulePosition: number) =>
			prisma.assignedTask.findFirstOrThrow({ where: { occurrenceScheduleId: schedule.id, schedulePosition } });
		const first = await occurrenceAt(0);
		expect(first.expiresAt).toEqual(new Date("2026-12-01T05:00:00Z"));

		jest.setSystemTime(new Date("2026-12-01T03:00:00Z"));
		await manage.saveTiming({
			...seriesEdit,
			position: 1,
			timing: { ...emptyTiming, show: "2026-12-01T17:00", by: "2026-12-02T07:00" },
		});
		const next = await occurrenceAt(1);
		const opening = new Date("2026-12-01T04:00:00Z");
		expect(next.availableAt).toEqual(opening);
		expect(await occurrenceAt(0)).toMatchObject({ id: first.id, expiresAt: opening, dueAt: first.dueAt });

		jest.setSystemTime(new Date("2026-12-01T04:30:00Z"));
		await expect(complete.complete({ householdId, id: first.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: next.id } });

		// A predecessor that had not been loaded before the edit uses the same version boundary.
		await prisma.assignedTask.delete({ where: { id: first.id } });
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		expect((await occurrenceAt(0)).expiresAt).toEqual(opening);
	});
});

test("clearing an explicit occurrence cutoff uses the next version's earlier opening", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: null });
		const seriesEdit = { householdId, id: source.id, scope: "series" as const, interval: 10080 as const };
		await manage.saveTiming({
			...seriesEdit,
			timing: { ...emptyTiming, show: "2026-11-24T18:00", expires: "2026-12-01T16:30" },
		});
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const first = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceScheduleId: schedule.id, schedulePosition: 0 },
		});
		jest.setSystemTime(new Date("2026-12-01T03:00:00Z"));
		await manage.saveTiming({
			...seriesEdit,
			position: 1,
			timing: { ...emptyTiming, show: "2026-12-01T17:00" },
		});
		const { occurrence } = await manage.timingDetails({ householdId, id: first.id });
		if (!occurrence) throw new Error("Expected the current occurrence");
		expect(occurrence.timing.expiresAt).toEqual(new Date("2026-12-01T03:30:00Z"));
		const clearCutoff = {
			householdId,
			id: first.id,
			scope: "occurrence" as const,
			timing: { ...occurrence.local, expires: null },
		};
		const timing = { expiresAt: new Date("2026-12-01T04:00:00Z"), hasExplicitExpiry: false };
		expect(await manage.previewTiming(clearCutoff)).toMatchObject({ timing });
		expect(await manage.saveTiming(clearCutoff)).toMatchObject({ timing });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject(timing);

		jest.setSystemTime(new Date("2026-12-01T04:30:00Z"));
		const next = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceScheduleId: schedule.id, schedulePosition: 1 },
		});
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: next.id } });
	});
});

test("a delayed opening still generates an unmaterialized predecessor during its extended window", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: null });
		const seriesEdit = { householdId, id: source.id, scope: "series" as const, interval: 10080 as const };
		await manage.saveTiming({ ...seriesEdit, timing: { ...emptyTiming, show: "2026-11-24T18:00" } });
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const predecessor = { occurrenceScheduleId: schedule.id, schedulePosition: 0 };
		jest.setSystemTime(new Date("2026-12-01T03:00:00Z"));
		await manage.saveTiming({
			...seriesEdit,
			position: 1,
			timing: { ...emptyTiming, show: "2026-12-01T19:00" },
		});
		const expiration = new Date("2026-12-01T06:00:00Z");
		expect((await prisma.assignedTask.findFirstOrThrow({ where: predecessor })).expiresAt).toEqual(expiration);
		await prisma.assignedTask.deleteMany({ where: predecessor });

		jest.setSystemTime(new Date("2026-12-01T05:30:00Z"));
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		const generated = await prisma.assignedTask.findFirstOrThrow({ where: predecessor });
		expect(generated.expiresAt).toEqual(expiration);
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: generated.id } });
	});
});

test("calendar tasks respect household boundaries, preserve moved and skipped rows, and share Quick log capacity", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: null });
		const timing = { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" };
		const edit = { householdId, id: source.id, scope: "series" as const, interval: 10080 as const, timing };
		await manage.saveTiming(edit);
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrences = () =>
			prisma.assignedTask.findMany({
				where: { occurrenceScheduleId: schedule.id },
				orderBy: { schedulePosition: "asc" },
			});
		const [first, following] = await occurrences();
		expect(first).toMatchObject({
			schedulePosition: 0,
			assignedToId: null,
			availableAt: new Date("2026-11-24T05:00Z"),
			dueAt: new Date("2026-11-24T18:00Z"),
		});
		expect(following.dueAt).toEqual(new Date("2026-12-01T18:00Z"));
		await expect(complete.complete({ householdId, id: first.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: null } });

		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		expect((await getDashboardData("doer", householdId)).assignedTasks).toMatchObject([
			{ id: first.id, group: "open" },
		]);
		expect(
			await getTasksTodoData({ householdId, userId: "doer", actingUserId: "doer", timeZone: "Pacific/Auckland" }),
		).toMatchObject([{ id: first.id }]);
		await manage.saveTiming({
			householdId,
			id: first.id,
			scope: "occurrence",
			timing: { ...emptyTiming, show: "2026-11-25T18:00", by: "2026-11-26T07:00", expires: "2026-11-26T08:00" },
		});
		expect((await occurrences()).slice(0, 2)).toMatchObject([
			{ id: first.id, schedulePosition: 0, dueAt: new Date("2026-11-25T18:00:00Z"), occurrenceOverridden: true },
			{ id: following.id, dueAt: following.dueAt },
		]);
		jest.setSystemTime(new Date("2026-11-25T17:01:00Z"));
		expect(await quickLog()).toMatchObject({ entry: { status: "PENDING", assignedTaskId: first.id } });
		await expect(complete.complete({ householdId, id: first.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
		jest.setSystemTime(new Date("2026-11-25T19:00:00Z"));
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: null } });

		const details = await manage.timingDetails({ householdId, id: source.id });
		expect(details.series?.position).toBe(1);
		await manage.skipOccurrence({ householdId, id: following.id });
		await manage.saveTiming({
			...edit,
			position: details.series?.position,
			timing: { ...emptyTiming, show: "2026-12-01T19:00", by: "2026-12-02T08:00" },
		});
		jest.setSystemTime(new Date("2026-12-01T07:00:00Z"));
		await Promise.all([
			refreshHouseholdTaskOccurrences(householdId, new Date()),
			refreshHouseholdTaskOccurrences(householdId, new Date()),
		]);
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: null } });
		const saved = await occurrences();
		expect(saved.filter((row) => row.schedulePosition === 2)).toMatchObject([
			{ dueAt: new Date("2026-12-08T19:00:00Z") },
		]);
		expect(saved.find((row) => row.id === following.id)?.skippedAt).toEqual(new Date("2026-11-25T19:00:00Z"));
	});
});

test("a flexible repeat finishes its current household cycle before activating its calendar schedule", async () => {
	await withTaskClock("2026-11-29T10:30:00Z", async () => {
		const task = await makeTask({ cadenceIntervalMinutes: 10080, cadenceTarget: 2 });
		await makeLog(task, { createdAt: new Date("2026-11-23T05:00:00Z") });
		const edit = {
			householdId,
			id: task.id,
			scope: "series" as const,
			interval: 10080 as const,
			timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
		};
		expect(await manage.previewTiming(edit)).toMatchObject({
			timing: { availableAt: new Date("2026-12-01T05:00:00Z") },
		});
		await manage.saveTiming(edit);
		const getTodo = () =>
			getTasksTodoData({ householdId, userId: "doer", actingUserId: "doer", timeZone: "Pacific/Auckland" });
		expect(await getTodo()).toMatchObject([{ id: task.id, progress: 1 }]);
		jest.setSystemTime(new Date("2026-11-29T11:00:00Z")); // Monday midnight in Auckland.
		expect(await getTodo()).toEqual([]);
		await expect(complete.complete({ householdId, id: task.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});
});

test("removing a calendar series archives its occurrences and stops generating them", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: null });
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 10080,
			timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
		});
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrences = () =>
			prisma.assignedTask.findMany({
				where: { occurrenceScheduleId: schedule.id },
				orderBy: { schedulePosition: "asc" },
			});
		const materialized = await occurrences();
		expect(materialized).toMatchObject([
			{ schedulePosition: 0, archivedAt: null },
			{ schedulePosition: 1, archivedAt: null },
		]);

		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		await expect(manage.delete({ householdId, id: source.id })).resolves.toEqual({ ok: true });
		const archivedAt = new Date("2026-11-24T05:00:00Z");
		expect(await occurrences()).toMatchObject([
			{ id: materialized[0].id, archivedAt },
			{ id: materialized[1].id, archivedAt },
		]);
		await expect(complete.complete({ householdId, id: materialized[0].id })).rejects.toMatchObject({
			code: "NOT_FOUND",
		});

		jest.setSystemTime(new Date("2026-12-08T05:00:00Z"));
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		expect((await occurrences()).map((row) => row.id)).toEqual(materialized.map((row) => row.id));
		expect(await prisma.assignedTask.count({ where: { householdId, archivedAt: null } })).toBe(0);
		expect(await prisma.pointLog.count()).toBe(0);
	});
});

test("two callers encountering an unmaterialized position create one row per key", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 10080,
			timing: { ...emptyTiming, show: "2026-11-24T18:00" },
		});
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const later = new Date("2026-12-22T06:00:00Z");
		await Promise.all([
			refreshHouseholdTaskOccurrences(householdId, later),
			refreshHouseholdTaskOccurrences(householdId, later),
		]);
		expect(
			await prisma.assignedTask.findMany({
				where: { occurrenceScheduleId: schedule.id, schedulePosition: 4 },
			}),
		).toMatchObject([{ availableAt: new Date("2026-12-22T05:00:00Z") }]);
	});
});

const reminderSetup = async (
	preferences: { taskReminders?: boolean; quietFrom?: string; quietUntil?: string } = {},
) => {
	const member = await prisma.householdMember.update({
		where: { householdId_userId: { householdId, userId: "doer" } },
		data: {
			joinedAt: new Date("2024-01-01T00:00:00Z"),
			notificationPreference: { create: { taskReminders: true, householdActivity: false, ...preferences } },
		},
	});
	await prisma.pushSubscription.create({
		data: { id: "device", endpoint: "https://push.invalid/device", userId: "doer", p256dh: "fake", auth: "fake" },
	});
	return member;
};

const reminderAt = "2026-11-24T20:00";
const reminderDue = "2026-11-24T07:00:00Z";
const oneOffReminder = async (overrides: Partial<Prisma.AssignedTaskUncheckedCreateInput> = {}) => {
	const task = await makeTask({ isRecurring: false, ...overrides });
	await manage.saveTiming({
		householdId,
		id: task.id,
		scope: "occurrence",
		timing: emptyTiming,
		reminder: { mode: "EXPLICIT", local: reminderAt },
	});
	return task;
};

const seriesReminder = async () => {
	const source = await makeTask({ isRecurring: false });
	await manage.saveTiming({
		householdId,
		id: source.id,
		scope: "series",
		interval: 10080,
		timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
		reminder: { mode: "DEADLINE", minutes: 660 },
	});
	return source;
};

const fakePush = (outcome: Awaited<ReturnType<PushSender>> = "SENT") =>
	jest.fn<ReturnType<PushSender>, Parameters<PushSender>>(async () => outcome);

const pushKeys = () => ({
	p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
	auth: randomBytes(16).toString("base64url"),
});

const pushTransportFixture = () => {
	const attempts: { request: EventEmitter & { destroy: jest.Mock }; reply: (statusCode: number) => IncomingMessage }[] =
		[];
	const request = jest.spyOn(https, "request").mockImplementation((_, _options, callback) => {
		const request = Object.assign(new EventEmitter(), { end: jest.fn(), destroy: jest.fn() });
		attempts.push({
			request,
			reply: (statusCode) => {
				const response = Object.assign(new EventEmitter(), { statusCode, complete: false, resume: jest.fn() });
				const message = response as unknown as IncomingMessage;
				callback?.(message);
				return message;
			},
		});
		return request as unknown as ReturnType<typeof https.request>;
	});
	return { attempts, restore: () => request.mockRestore() };
};

test("an active response body cannot extend the absolute push deadline", async () => {
	const fixture = pushTransportFixture();
	jest.useFakeTimers();
	try {
		const outcome = sendSubscriptionPush(
			{ id: "device", endpoint: "https://push.invalid/device", ...pushKeys() },
			{ title: "Reminder", body: "Bins" },
			120,
		);
		const [attempt] = fixture.attempts;
		const response = attempt.reply(201);
		jest.advanceTimersByTime(9_999);
		response.emit("data", Buffer.from("still sending"));
		expect(attempt.request.destroy).not.toHaveBeenCalled();
		jest.advanceTimersByTime(1);
		expect(await outcome).toBe("AMBIGUOUS");
		expect(attempt.request.destroy).toHaveBeenCalledTimes(1);
	} finally {
		fixture.restore();
		jest.useRealTimers();
	}
});

test("an interrupted provider rejection is ambiguous and the next reminder tick still sends", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		await prisma.pushSubscription.update({ where: { id: "device" }, data: pushKeys() });
		const first = await oneOffReminder();
		const later = await oneOffReminder();
		await manage.saveTiming({
			householdId,
			id: later.id,
			scope: "occurrence",
			timing: emptyTiming,
			reminder: { mode: "EXPLICIT", local: "2026-11-24T20:01" },
		});
		const fixture = pushTransportFixture();
		try {
			const sender = fakePush();
			sender.mockImplementation((device, payload, ttl) => {
				const outcome = sendSubscriptionPush(device, payload, ttl);
				const [attempt] = fixture.attempts.slice(-1);
				if (fixture.attempts.length === 1) {
					attempt.reply(503).emit("close");
				} else {
					const response = attempt.reply(201);
					response.complete = true;
					response.emit("end");
				}
				return outcome;
			});
			jest.setSystemTime(new Date(reminderDue));
			await runTaskReminderTick({ sender });
			jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
			await runTaskReminderTick({ sender });
			expect(sender).toHaveBeenCalledTimes(2);
			const items = await prisma.scheduledPushItem.findMany({
				select: { taskId: true, delivery: { select: { status: true } } },
			});
			expect(items).toEqual(
				expect.arrayContaining([
					{ taskId: first.id, delivery: { status: "AMBIGUOUS" } },
					{ taskId: later.id, delivery: { status: "SENT" } },
				]),
			);
		} finally {
			fixture.restore();
		}
	});
});

test("discovers a live calendar reminder after approval completes its one-off source", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const source = await makeTask({ isRecurring: false });
		const { entry } = await complete.complete({ householdId, id: source.id });
		expect(entry.status).toBe("PENDING");
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 10080,
			timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
			reminder: { mode: "DEADLINE", minutes: 660 },
		});
		await approval.updateStatus({ id: entry.id, action: "approve" });
		expect(await prisma.assignedTask.findUnique({ where: { id: source.id } })).toMatchObject({ status: "COMPLETED" });
		// Jump past all occurrences materialized at conversion. Only the schedule can discover the latest one.
		jest.setSystemTime(new Date("2026-12-22T07:00:00Z"));
		const sender = fakePush();
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		const item = await prisma.scheduledPushItem.findFirstOrThrow();
		expect(await prisma.assignedTask.findUnique({ where: { id: item.taskId } })).toMatchObject({ schedulePosition: 4 });

		await prisma.assignedTask.update({ where: { id: source.id }, data: { archivedAt: new Date() } });
		jest.setSystemTime(new Date("2026-12-29T07:00:00Z"));
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
	});
});

test.each(["complete", "Quick log"])("a pending %s suppresses the calendar reminder", async (path) => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const source = await seriesReminder();
		const occurrence = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule: { sourceId: source.id }, schedulePosition: 0 },
		});
		jest.setSystemTime(new Date("2026-11-24T06:50:00Z"));
		const result = path === "complete" ? await complete.complete({ householdId, id: occurrence.id }) : await quickLog();
		expect(result.entry).toMatchObject({ assignedTaskId: occurrence.id, status: "PENDING" });
		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush();
		await runTaskReminderTick({ sender });
		expect(sender).not.toHaveBeenCalled();
	});
});

test("late Quick log leaves the current occurrence reminder eligible", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const source = await seriesReminder();
		const occurrences = await prisma.assignedTask.findMany({
			where: { occurrenceSchedule: { sourceId: source.id } },
			orderBy: { schedulePosition: "asc" },
		});
		const [previous, current] = occurrences;
		jest.setSystemTime(new Date("2026-12-01T06:50:00Z"));
		const logged = await ownLogs.create({
			householdId,
			type: "preset",
			presetId: "preset",
			performedAt: new Date("2026-11-24T06:50:00Z"),
		});
		expect(logged.entry).toMatchObject({ assignedTaskId: previous.id, status: "PENDING" });
		jest.setSystemTime(new Date("2026-12-01T07:00:00Z"));
		const sender = fakePush();
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		const delivery = await prisma.scheduledPushDelivery.findFirstOrThrow({ include: { items: true } });
		expect(delivery.items.map(({ taskId }) => taskId)).toEqual([current.id]);
	});
});

test("groups a relative calendar reminder and an Open explicit reminder after a competing claim", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		const member = await reminderSetup();
		const source = await seriesReminder();
		const series = (await manage.timingDetails({ householdId, id: source.id })).series;
		expect(series?.timing?.reminder).toMatchObject({
			at: new Date(reminderDue),
			inWindow: true,
			recipient: { name: "Sam" },
		});
		const open = await makeTask({ isRecurring: false, assignedToId: null });
		const edit = {
			householdId,
			id: open.id,
			scope: "occurrence" as const,
			timing: emptyTiming,
			reminder: { mode: "EXPLICIT" as const, local: reminderAt, openRecipientMemberId: member.id },
		};
		expect((await manage.previewTiming(edit)).timing?.reminder).toMatchObject({
			at: new Date(reminderDue),
			inWindow: true,
			recipient: { name: "Sam" },
		});
		await manage.saveTiming(edit);
		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush();
		await Promise.all([runTaskReminderTick({ sender }), runTaskReminderTick({ sender })]);
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		const delivery = await prisma.scheduledPushDelivery.findFirstOrThrow({ include: { items: true } });
		expect(delivery).toMatchObject({ membershipId: member.id, status: "SENT" });
		expect(delivery.items.map((item) => item.logicalKey)).toEqual(
			expect.arrayContaining([expect.stringMatching(/^occurrence:.*:0$/), `task:${open.id}`]),
		);
		expect(sender).toHaveBeenCalledWith(
			expect.objectContaining({ id: "device" }),
			expect.objectContaining({
				body: "2 tasks are still to do.",
				url: `/${householdId}/tasks?userId=doer&reminder=${delivery.id}#reminded-tasks`,
			}),
			1800,
		);
		const getTodo = (actingUserId: string) =>
			getTasksTodoPageData({
				householdId,
				userId: "doer",
				actingUserId,
				reminderId: delivery.id,
				timeZone: "Pacific/Auckland",
			});
		expect((await getTodo("doer")).remindedEntries?.map((entry) => entry.id).sort()).toEqual(
			delivery.items.map((item) => item.taskId).sort(),
		);
		expect((await getTodo("approver")).remindedEntries).toBeNull();
	});
});

test("moves a relative reminder with its occurrence, preserves an explicit timestamp and suppresses a skip", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const source = await seriesReminder();
		const occurrence = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule: { sourceId: source.id }, schedulePosition: 0 },
		});
		const edit = {
			householdId,
			id: occurrence.id,
			scope: "occurrence" as const,
			timing: { ...emptyTiming, show: "2026-11-25T18:00", by: "2026-11-26T07:00" },
		};
		const movedDue = new Date("2026-11-25T07:00:00Z");
		expect((await manage.saveTiming(edit)).timing?.reminder).toMatchObject({ at: movedDue, inWindow: true });
		const sender = fakePush();
		jest.setSystemTime(new Date(reminderDue));
		await runTaskReminderTick({ sender });
		expect(sender).not.toHaveBeenCalled();
		await complete.saveTiming({
			...edit,
			reminder: { mode: "EXPLICIT", local: "2026-11-25T20:00" },
		});
		const rescheduled = await manage.saveTiming({
			...edit,
			timing: { ...emptyTiming, show: "2026-11-26T18:00", by: "2026-11-27T07:00" },
		});
		expect(rescheduled.timing?.reminder).toMatchObject({ at: movedDue, inWindow: false });
		await manage.saveTiming({ ...edit, reminder: { mode: "INHERIT" } });
		jest.setSystemTime(movedDue);
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		expect(await prisma.scheduledPushItem.findFirst()).toMatchObject({ taskId: occurrence.id });

		const following = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule: { sourceId: source.id }, schedulePosition: 1 },
		});
		await manage.skipOccurrence({ householdId, id: following.id });
		jest.setSystemTime(new Date("2026-12-01T07:00:00Z"));
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
	});
});

test.each(["opted out", "quiet hours", "removed membership", "task expiry", "downtime expiry"] as const)(
	"skips a due reminder after %s",
	async (reason) => {
		await withTaskClock("2026-11-23T20:00:00Z", async () => {
			const member = await reminderSetup({
				taskReminders: reason !== "opted out",
				...(reason === "quiet hours" ? { quietFrom: "19:00", quietUntil: "06:00" } : {}),
			});
			const task = await oneOffReminder();
			if (reason === "removed membership") await prisma.householdMember.delete({ where: { id: member.id } });
			if (reason === "task expiry") {
				await prisma.assignedTask.update({ where: { id: task.id }, data: { expiresAt: new Date(reminderDue) } });
			}
			jest.setSystemTime(new Date(reason === "downtime expiry" ? "2026-11-24T07:30:00Z" : reminderDue));
			const sender = fakePush();
			await runTaskReminderTick({ sender });
			expect(sender).not.toHaveBeenCalled();
		});
	},
);

test("retries only a definitively rejected device and keeps ambiguous devices sealed", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		await oneOffReminder();
		await prisma.pushSubscription.createMany({
			data: ["ambiguous", "accepted"].map((id) => ({
				id,
				endpoint: `https://push.invalid/${id}`,
				userId: "doer",
				p256dh: "fake",
				auth: "fake",
			})),
		});
		const sender = fakePush();
		sender.mockImplementation(async ({ id }) => {
			if (id === "ambiguous") throw new Error("connection reset");
			if (id === "device") return "RETRY";
			return "SENT";
		});
		jest.setSystemTime(new Date(reminderDue));
		await runTaskReminderTick({ sender });
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(3);

		jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
		const retry = fakePush();
		await runTaskReminderTick({ sender: retry });
		expect(retry).toHaveBeenCalledTimes(1);
		expect(retry.mock.calls[0][0].id).toBe("device");
		expect(retry.mock.calls[0][1].url).toBe(sender.mock.calls[0][1].url);
		expect(
			await prisma.scheduledPushDevice.findMany({ orderBy: { subscriptionId: "asc" }, select: { status: true } }),
		).toEqual([{ status: "SENT" }, { status: "AMBIGUOUS" }, { status: "SENT" }]);
	});
});

test("a grouped retry keeps the longer window and narrows only the new device link", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const short = await oneOffReminder();
		const longer = await makeTask({ isRecurring: false, assignedToId: null });
		await manage.saveTiming({
			householdId,
			id: short.id,
			scope: "occurrence",
			timing: { ...emptyTiming, by: "2026-11-24T20:01" },
		});
		const { id: membershipId } = await prisma.householdMember.findUniqueOrThrow({
			where: { householdId_userId: { householdId, userId: "doer" } },
		});
		await manage.saveTiming({
			householdId,
			id: longer.id,
			scope: "occurrence",
			timing: emptyTiming,
			reminder: { mode: "EXPLICIT", local: reminderAt, openRecipientMemberId: membershipId },
		});
		await prisma.pushSubscription.create({
			data: { id: "accepted", endpoint: "https://push.invalid/accepted", userId: "doer", p256dh: "fake", auth: "fake" },
		});

		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush();
		sender.mockImplementation(async ({ id }) => (id === "accepted" ? "SENT" : "RETRY"));
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(2);
		const [, initial, ttl] = sender.mock.calls[0];
		expect(initial.title).toBe("Task reminders");
		expect(ttl).toBe(60);
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "RETRY" });

		jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
		const retry = fakePush();
		await runTaskReminderTick({ sender: retry });
		expect(retry).toHaveBeenCalledTimes(1);
		const [device, payload, retryTtl] = retry.mock.calls[0];
		expect(device.id).toBe("device");
		expect(payload.title).toBe("Task reminder");
		expect(payload.url).not.toBe(initial.url);
		expect(retryTtl).toBe(1740);
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "SENT", retryAt: null });

		const getReminded = async (href: string | undefined, actingUserId = "doer") => {
			if (!href) throw new Error("Expected a reminder link");
			const { searchParams } = new URL(href, "https://tskr.invalid");
			const data = await getTasksTodoPageData({
				householdId,
				userId: "doer",
				actingUserId,
				reminderId: searchParams.get("reminder"),
				reminderSelection: searchParams.get("selection") ?? undefined,
				timeZone: "Pacific/Auckland",
			});
			return data.remindedEntries?.map((entry) => entry.id).sort() ?? null;
		};
		// The short task is overdue but still actionable on To do without an explicit cutoff.
		expect(await getReminded(initial.url)).toEqual([short.id, longer.id].sort());
		expect(await getReminded(payload.url)).toEqual([longer.id]);
		expect(await getReminded(payload.url, "approver")).toBeNull();
	});
});

test("checks task capacity again before retrying a definite rejection", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		await oneOffReminder();
		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush("RETRY");
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		expect((await quickLog()).entry.status).toBe("PENDING");
		jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "SKIPPED" });
	});
});

test("reclaims live reminders when a short item expires before transport", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const short = await oneOffReminder();
		const longer = await oneOffReminder();
		await manage.saveTiming({
			householdId,
			id: short.id,
			scope: "occurrence",
			timing: { ...emptyTiming, by: "2026-11-24T20:01" },
		});
		const claimedAt = new Date("2026-11-24T07:00:59.999Z");
		const transportAt = new Date("2026-11-24T07:01:00.001Z");
		const clock = jest
			.fn(() => transportAt)
			.mockReturnValueOnce(claimedAt)
			.mockReturnValueOnce(claimedAt)
			.mockReturnValueOnce(claimedAt);
		const sender = fakePush();
		await runTaskReminderTick({ clock, sender });
		expect(sender).not.toHaveBeenCalled();
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "RETRY", retryAt: transportAt });

		const nextTick = new Date("2026-11-24T07:01:15Z");
		await runTaskReminderTick({ clock: () => nextTick, sender });
		await runTaskReminderTick({ clock: () => nextTick, sender });
		expect(sender).toHaveBeenCalledTimes(1);
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "SENT", retryAt: null });
		expect(await prisma.scheduledPushItem.findMany({ select: { taskId: true } })).toEqual([{ taskId: longer.id }]);
	});
});

test("rechecks the cutoff separately before sending to each device", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const short = await oneOffReminder();
		await oneOffReminder();
		await manage.saveTiming({
			householdId,
			id: short.id,
			scope: "occurrence",
			timing: { ...emptyTiming, by: "2026-11-24T20:01" },
		});
		await prisma.pushSubscription.create({
			data: { id: "another", endpoint: "https://push.invalid/another", userId: "doer", p256dh: "fake", auth: "fake" },
		});
		const cutoff = new Date("2026-11-24T07:01:00Z");
		let now = new Date(cutoff.getTime() - 1);
		const clock = () => now;
		const sender = fakePush().mockImplementationOnce(async () => {
			now = cutoff;
			return "SENT";
		});
		await runTaskReminderTick({ clock, sender });
		expect(sender).toHaveBeenCalledTimes(1);
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "RETRY", retryAt: cutoff });

		now = new Date(cutoff.getTime() + 15_000);
		await runTaskReminderTick({ clock, sender });
		expect(sender).toHaveBeenCalledTimes(2);
		const [[firstDevice, firstPush], [secondDevice, secondPush]] = sender.mock.calls;
		expect(secondDevice.id).not.toBe(firstDevice.id);
		expect(firstPush.title).toBe("Task reminders");
		expect(secondPush.title).toBe("Task reminder");
		expect(secondPush.url).not.toBe(firstPush.url);
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "SENT", retryAt: null });
	});
});

test.each([
	{ deadline: "01", unsubscribed: false, quiet: false },
	{ deadline: "02", unsubscribed: false, quiet: false },
	{ deadline: "04", unsubscribed: false, quiet: false },
	{ deadline: "04", unsubscribed: true, quiet: false },
	{ deadline: "04", unsubscribed: false, quiet: true },
])(
	"keeps device retry times independent with a 07:$deadline cutoff (unsubscribed: $unsubscribed, quiet: $quiet)",
	async ({ deadline, unsubscribed, quiet }) => {
		await withTaskClock("2026-11-23T20:00:00Z", async () => {
			await reminderSetup(quiet ? { quietFrom: "20:01", quietUntil: "20:02" } : {});
			const short = await oneOffReminder();
			const longer = await oneOffReminder();
			for (const [task, minute] of [
				[short, "01"],
				[longer, deadline],
			] as const) {
				await manage.saveTiming({
					householdId,
					id: task.id,
					scope: "occurrence",
					timing: { ...emptyTiming, by: `2026-11-24T20:${minute}` },
				});
			}
			await prisma.pushSubscription.create({
				data: { id: "another", endpoint: "https://push.invalid/another", userId: "doer", p256dh: "fake", auth: "fake" },
			});
			const cutoff = new Date("2026-11-24T07:01:00Z");
			const providerRetryAt = new Date("2026-11-24T07:02:00Z");
			let now = new Date(+cutoff - 1);
			const clock = () => now;
			const sender = fakePush().mockImplementationOnce(async () => {
				now = cutoff;
				return "RETRY";
			});
			await runTaskReminderTick({ clock, sender });
			expect(sender).toHaveBeenCalledTimes(1);
			const rejectedId = sender.mock.calls[0][0].id;
			const unstartedId = rejectedId === "device" ? "another" : "device";
			const readDevice = (subscriptionId: string) =>
				prisma.scheduledPushDevice.findFirstOrThrow({ where: { subscriptionId } });
			const readDelivery = () => prisma.scheduledPushDelivery.findFirstOrThrow();
			const longerIsLive = deadline !== "01";
			const canRetryRejection = deadline === "04";
			expect(await readDevice(rejectedId)).toMatchObject({
				status: canRetryRejection ? "RETRY" : "FAILED",
				retryAt: canRetryRejection ? providerRetryAt : null,
			});
			expect(await readDevice(unstartedId)).toMatchObject({
				status: longerIsLive ? "RETRY" : "SKIPPED",
				retryAt: longerIsLive ? cutoff : null,
			});
			expect(await readDelivery()).toMatchObject({
				status: longerIsLive ? "RETRY" : "FAILED",
				retryAt: longerIsLive ? cutoff : null,
			});

			if (unsubscribed) await prisma.pushSubscription.delete({ where: { id: unstartedId } });
			const retried = fakePush();
			now = new Date(+cutoff + 15_000);
			await runTaskReminderTick({ clock, sender: retried });
			const sentEarly = longerIsLive && !unsubscribed && !quiet;
			expect(retried.mock.calls.map(([{ id }]) => id)).toEqual(sentEarly ? [unstartedId] : []);
			if (sentEarly) {
				expect(retried.mock.calls[0][1].title).toBe("Task reminder");
				expect(await prisma.scheduledPushItem.findMany({ select: { taskId: true } })).toEqual([{ taskId: longer.id }]);
			}
			expect(await readDelivery()).toMatchObject({ retryAt: canRetryRejection ? providerRetryAt : null });
			if (unsubscribed || quiet)
				expect(await readDevice(unstartedId)).toMatchObject({ status: "SKIPPED", retryAt: null });

			await prisma.$disconnect();
			now = new Date(+providerRetryAt - 1);
			await runTaskReminderTick({ clock, sender: retried });
			expect(retried).toHaveBeenCalledTimes(Number(sentEarly));
			now = providerRetryAt;
			await runTaskReminderTick({ clock, sender: retried });
			expect(retried.mock.calls.map(([{ id }]) => id)).toEqual([
				...(sentEarly ? [unstartedId] : []),
				...(canRetryRejection ? [rejectedId] : []),
			]);
			expect(await readDelivery()).toMatchObject({ status: longerIsLive ? "SENT" : "FAILED", retryAt: null });
		});
	},
);

test("an abandoned in-flight claim remains sealed after a worker restart", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		const member = await reminderSetup();
		const task = await oneOffReminder();
		await prisma.scheduledPushDelivery.create({
			data: {
				membershipId: member.id,
				kind: "taskReminder",
				status: "SENDING",
				scheduledAt: new Date(reminderDue),
				attemptedAt: new Date(reminderDue),
				devices: { create: { subscriptionId: "device", status: "SENDING" } },
				items: {
					create: { membershipId: member.id, kind: "taskReminder", taskId: task.id, logicalKey: `task:${task.id}` },
				},
			},
		});
		jest.setSystemTime(new Date("2026-11-24T07:05:00Z"));
		const sender = fakePush();
		await runTaskReminderTick({ sender });
		expect(sender).not.toHaveBeenCalled();
		expect(await prisma.scheduledPushDelivery.findFirst()).toMatchObject({ status: "AMBIGUOUS" });
	});
});

test("abandoning a claim seals its device and preserves an unclaimed future retry", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		const { id: membershipId } = await reminderSetup();
		const task = await oneOffReminder();
		await prisma.pushSubscription.create({
			data: { id: "another", endpoint: "https://push.invalid/another", userId: "doer", p256dh: "fake", auth: "fake" },
		});
		const due = new Date("2026-11-24T07:01:00Z");
		const future = new Date("2026-11-24T07:04:00Z");
		const kind = "taskReminder";
		const { id } = await prisma.scheduledPushDelivery.create({
			data: {
				membershipId,
				kind,
				status: "RETRY",
				scheduledAt: new Date(reminderDue),
				retryAt: due,
				devices: {
					create: [
						{ subscriptionId: "device", status: "RETRY", retryAt: due },
						{ subscriptionId: "another", status: "RETRY", retryAt: future },
					],
				},
				items: { create: { membershipId, kind, taskId: task.id, logicalKey: `task:${task.id}` } },
			},
		});
		let now = due;
		const clock = () => now;
		const startHeldTick = async () => {
			const started = Promise.withResolvers<string>();
			const done = Promise.withResolvers<Awaited<ReturnType<PushSender>>>();
			const tick = runTaskReminderTick({
				clock,
				sender: async (device) => {
					started.resolve(device.id);
					return done.promise;
				},
			});
			const deviceId = await Promise.race([started.promise, tick]);
			return { deviceId, finish: () => done.resolve("SENT"), tick };
		};
		const initial = await startHeldTick();
		expect(initial.deviceId).toBe("device");

		now = new Date("2026-11-24T07:03:00Z");
		const sweep = fakePush();
		await runTaskReminderTick({ clock, sender: sweep });
		expect(sweep).not.toHaveBeenCalled();
		expect(await prisma.scheduledPushDelivery.findUnique({ where: { id } })).toMatchObject({
			status: "RETRY",
			retryAt: future,
		});

		now = future;
		const recovered = await startHeldTick();
		expect(recovered.deviceId).toBe("another");
		initial.finish();
		await initial.tick;
		expect(await prisma.scheduledPushDelivery.findUnique({ where: { id } })).toMatchObject({ status: "SENDING" });
		recovered.finish();
		await recovered.tick;
		expect(
			await prisma.scheduledPushDevice.findMany({
				where: { deliveryId: id },
				orderBy: { subscriptionId: "asc" },
				select: { status: true, retryAt: true },
			}),
		).toEqual([
			{ status: "SENT", retryAt: null },
			{ status: "AMBIGUOUS", retryAt: null },
		]);
	});
});

test("a flexible reminder uses the household cycle and gives each cycle one identity", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const task = await makeTask({ cadenceIntervalMinutes: 10080, cadenceTarget: 2 });
		const input = {
			householdId,
			id: task.id,
			scope: "flexible" as const,
			timing: emptyTiming,
			reminder: { mode: "CYCLE" as const, day: 2, time: "20:00" },
		};
		expect((await complete.saveTiming(input)).timing?.reminder).toMatchObject({ at: new Date(reminderDue) });
		const sender = fakePush();
		jest.setSystemTime(new Date(reminderDue));
		await quickLog();
		await runTaskReminderTick({ sender });
		await runTaskReminderTick({ sender });
		jest.setSystemTime(new Date("2026-12-01T07:00:00Z"));
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(2);
		const keys = await prisma.scheduledPushItem.findMany({
			orderBy: { logicalKey: "asc" },
			select: { logicalKey: true },
		});
		expect(keys.map((row) => row.logicalKey)).toEqual([
			`cycle:${task.id}:2026-11-22T11:00:00.000Z`,
			`cycle:${task.id}:2026-11-29T11:00:00.000Z`,
		]);
	});
});

test("a confirmed retry links only the remaining due tasks and a moved reminder can claim its new slot", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		await reminderSetup();
		const original = await oneOffReminder();
		const moved = await oneOffReminder();
		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush("RETRY");
		await runTaskReminderTick({ sender });
		const first = await prisma.scheduledPushDelivery.findFirstOrThrow();
		expect(sender).toHaveBeenCalledTimes(1);
		expect(first.status).toBe("RETRY");

		await manage.saveTiming({
			householdId,
			id: moved.id,
			scope: "occurrence",
			timing: emptyTiming,
			reminder: { mode: "EXPLICIT", local: "2026-11-24T20:03" },
		});
		const retry = fakePush();
		jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
		await runTaskReminderTick({ sender: retry });
		expect(retry).toHaveBeenCalledTimes(1);
		expect(retry.mock.calls[0][1]).toMatchObject({ title: "Task reminder", url: sender.mock.calls[0][1].url });
		expect(
			await prisma.scheduledPushItem.findMany({ where: { deliveryId: first.id }, select: { taskId: true } }),
		).toEqual([{ taskId: original.id }]);

		jest.setSystemTime(new Date("2026-11-24T07:03:00Z"));
		await runTaskReminderTick({ sender: retry });
		expect(retry).toHaveBeenCalledTimes(2);
		expect(retry.mock.calls[1][1].url).not.toBe(sender.mock.calls[0][1].url);
		expect(await prisma.scheduledPushDelivery.count({ where: { status: "SENT" } })).toBe(2);
	});
});

const setupRotation = async (order = ["doer", "approver", "outsider"], defaultAssigneeId: string | null = null) => {
	await prisma.householdMember.create({ data: { householdId, userId: "outsider" } });
	const members = await prisma.householdMember.findMany({ where: { householdId } });
	const memberIds = new Map(members.map((member) => [member.userId, member.id]));
	const source = await makeTask({ isRecurring: false, assignedToId: defaultAssigneeId });
	const series = {
		householdId,
		id: source.id,
		scope: "series" as const,
		interval: 10080 as const,
		timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
		rotationMemberIds: order.map((userId) => memberIds.get(userId) ?? ""),
	};
	await manage.saveTiming(series);
	const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
	const occurrence = (schedulePosition: number) =>
		prisma.assignedTask.findUniqueOrThrow({
			where: { occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: schedule.id, schedulePosition } },
		});
	return { series, memberIds, schedule, occurrence };
};

test("rotation follows calendar positions and puts each assignee in the right board group even after missed turns", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { schedule, occurrence } = await setupRotation();
		const todo = (userId = "all") =>
			getTasksTodoData({ householdId, actingUserId: "doer", userId, timeZone: "Pacific/Auckland" });
		const first = await occurrence(0);
		const second = await occurrence(1);
		expect(first.assignedToId).toBe("doer");
		expect(second.assignedToId).toBe("approver");
		expect(await todo()).toEqual([]);

		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		expect(await todo()).toMatchObject([{ id: first.id, group: "mine", assigneeId: "doer" }]);
		expect(await quickLog()).toMatchObject({ entry: { assignedTaskId: first.id, status: "PENDING" } });
		await expect(complete.complete({ householdId, id: first.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });

		jest.setSystemTime(new Date("2026-12-01T05:00:00Z"));
		expect((await getDashboardData("doer", householdId)).assignedTasks).toMatchObject([
			{ id: second.id, group: "others", assigneeId: "approver" },
		]);
		expect(await todo("doer")).toEqual([]);
		expect(await todo("approver")).toMatchObject([{ id: second.id, group: "mine" }]);

		jest.setSystemTime(new Date("2026-12-29T05:00:00Z"));
		const entries = await todo();
		const sixth = await occurrence(5);
		expect(entries).toMatchObject([{ id: sixth.id, group: "others", assigneeId: "outsider" }]);
		expect(sixth.assignedToId).toBe("outsider");
		expect(await prisma.assignedTask.count({ where: { occurrenceScheduleId: schedule.id, schedulePosition: 4 } })).toBe(
			0,
		);
		expect(await occurrence(0)).toMatchObject({ id: first.id, assignedToId: "doer" });
	});
});

test("rotation supports approver-only reassignment to a current member or Open without changing the following turn", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence } = await setupRotation();
		const first = await occurrence(0);
		const second = await occurrence(1);
		const request = {
			householdId,
			id: first.id,
			scope: "occurrence" as const,
			timing: series.timing,
			occurrenceAssignee: { memberId: memberIds.get("outsider") ?? "" },
		};
		await expect(complete.saveTiming(request)).rejects.toMatchObject({ code: "FORBIDDEN" });
		const membership = { id: memberIds.get("approver") };
		await prisma.householdMember.update({ where: membership, data: { role: "DOER" } });
		await expect(manage.saveTiming(request)).rejects.toMatchObject({ code: "FORBIDDEN" });
		await prisma.householdMember.update({ where: membership, data: { role: "APPROVER" } });
		await expect(
			manage.saveTiming({ ...request, occurrenceAssignee: { memberId: "not-in-household" } }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await manage.saveTiming(request);
		await expect(manage.update({ householdId, id: series.id, assigneeId: "doer" })).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		expect(await occurrence(0)).toMatchObject({ id: first.id, assignedToId: "outsider", dueAt: first.dueAt });
		expect(await occurrence(1)).toEqual(second);

		await manage.saveTiming({ ...request, occurrenceAssignee: { memberId: null } });
		expect(await occurrence(0)).toMatchObject({ assignedToId: null, occurrenceAssigneeOverride: { memberId: null } });
		await manage.saveTiming({ ...request, occurrenceAssignee: null });
		expect(await occurrence(0)).toMatchObject({ assignedToId: "doer", occurrenceAssigneeOverride: null });

		await manage.saveTiming(request);
		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		expect((await getDashboardData("doer", householdId)).assignedTasks).toMatchObject([
			{ id: first.id, group: "others", assigneeId: "outsider" },
		]);
		await quickLog();
		await expect(manage.saveTiming({ ...request, occurrenceAssignee: null })).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		expect(await occurrence(1)).toEqual(second);
	});
});

test("rotation resolves a departed occurrence override even when completing from a stale board", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence } = await setupRotation();
		const first = await occurrence(0);
		await manage.saveTiming({
			householdId,
			id: first.id,
			scope: "occurrence",
			timing: series.timing,
			occurrenceAssignee: { memberId: memberIds.get("outsider") ?? "" },
		});
		await prisma.householdMember.delete({ where: { id: memberIds.get("outsider") } });
		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		expect(await occurrence(0)).toMatchObject({ assignedToId: "outsider" });
		expect(await complete.complete({ householdId, id: first.id })).toMatchObject({
			entry: { assignedTaskId: first.id, status: "PENDING" },
		});
		expect(await occurrence(0)).toMatchObject({ assignedToId: "doer" });
	});
});

test("returning to a departed fixed assignee saves Open for the new turns", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence } = await setupRotation(["doer", "approver"], "doer");
		const source = await prisma.assignedTask.findUniqueOrThrow({ where: { id: series.id } });
		const earlierWork = await makeLog(source, { createdAt: new Date("2026-11-22T05:00:00Z") });
		const first = await occurrence(0);
		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		const { entry } = await complete.complete({ householdId, id: first.id });
		await approval.updateStatus({ id: entry.id, action: "approve" });
		const fulfilled = await occurrence(0);
		await prisma.householdMember.delete({ where: { id: memberIds.get("doer") } });

		const details = await manage.timingDetails(series);
		expect(details.assignmentMembers.map(({ userId }) => userId)).not.toContain("doer");
		expect(details.series?.position).toBe(1);
		const second = await occurrence(1);
		expect(second.assignedToId).toBe("approver");
		await manage.saveTiming({
			...series,
			position: 1,
			timing: details.series?.local ?? emptyTiming,
			rotationMemberIds: null,
		});
		expect((await manage.timingDetails(series)).defaultAssigneeId).toBeNull();
		expect(await prisma.taskOccurrenceAssigneeSnapshot.findUnique({ where: { logId: earlierWork.id } })).toMatchObject({
			assignedToId: "doer",
		});
		expect(await occurrence(0)).toEqual(fulfilled);
		expect(await occurrence(1)).toEqual({ ...second, assignedToId: null });

		for (const [date, position] of [
			["2026-12-01T05:00:00Z", 1],
			["2026-12-22T05:00:00Z", 4],
		] as const) {
			jest.setSystemTime(new Date(date));
			const board = (await getDashboardData("approver", householdId)).assignedTasks;
			const turn = await occurrence(position);
			// Reminder delivery uses this same persisted recipient after refreshing occurrences.
			expect(turn.assignedToId).toBeNull();
			expect(board).toMatchObject([{ id: turn.id, group: "open", assigneeId: null }]);
		}
		expect(await occurrence(0)).toEqual(fulfilled);
	});
});

test("an approver can reassign a reopened occurrence without editing timing or prior log provenance", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence } = await setupRotation();
		const first = await occurrence(0);
		const second = await occurrence(1);
		const detailsInput = { householdId, id: first.id };
		const edit = {
			...detailsInput,
			scope: "occurrence" as const,
			timing: series.timing,
			occurrenceAssignee: { memberId: memberIds.get("outsider") ?? "" },
		};
		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		const { entry } = await complete.complete(detailsInput);
		expect(entry.status).toBe("PENDING");
		expect((await manage.timingDetails(detailsInput)).occurrence).toMatchObject({
			canEdit: false,
			assignment: { canReassign: false },
		});
		await expect(manage.previewTiming(edit)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(manage.saveTiming(edit)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(await occurrence(0)).toEqual(first);

		await approval.updateStatus({ id: entry.id, action: "reject" });
		expect((await manage.timingDetails(series)).occurrence).toMatchObject({
			id: first.id,
			canEdit: false,
			assignment: { canReassign: true, assigneeId: "doer" },
		});
		const retime = { ...edit, timing: { ...edit.timing, by: "2026-11-25T08:00" } };
		await expect(manage.previewTiming(retime)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(manage.saveTiming(retime)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(manage.skipOccurrence(detailsInput)).rejects.toMatchObject({ code: "BAD_REQUEST" });
		await expect(complete.saveTiming(edit)).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(await manage.previewTiming(edit)).toMatchObject({
			timing: { availableAt: first.availableAt, dueAt: first.dueAt, expiresAt: first.expiresAt },
		});
		expect(await occurrence(0)).toEqual(first);
		await manage.saveTiming(edit);
		expect(await occurrence(0)).toEqual({
			...first,
			assignedToId: "outsider",
			occurrenceAssigneeOverride: edit.occurrenceAssignee,
		});
		expect(await occurrence(1)).toEqual(second);
		expect((await getDashboardData("approver", householdId)).assignedTasks).toMatchObject([
			{ id: first.id, group: "others", assigneeId: "outsider" },
		]);
		await ownLogs.updateStatus({ id: entry.id, action: "resubmit" });
		const done = await getWeekViewData({
			householdId,
			userId: "all",
			timeZone: "Pacific/Auckland",
			dateFormat: "DMY",
			timeFormat: "H24",
			range: {
				start: new Date("2026-11-24T00:00:00Z"),
				end: new Date("2026-11-25T00:00:00Z"),
				labelKey: "calendarWeek",
			},
		});
		expect(done.timeline).toMatchObject([{ id: entry.id, assignedTaskId: first.id, assignedTo: { id: "doer" } }]);
		await approval.updateStatus({ id: entry.id, action: "reject" });
		jest.setSystemTime(new Date("2026-12-01T05:00:00Z"));
		expect((await manage.timingDetails(detailsInput)).occurrence?.assignment?.canReassign).toBe(false);
		await expect(manage.saveTiming({ ...edit, occurrenceAssignee: null })).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
	});
});

test("a fixed calendar series can change its default without replacing an occurrence's Open override", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		const timing = { ...emptyTiming, show: "2026-11-24T18:00" };
		await manage.saveTiming({ householdId, id: source.id, scope: "series", interval: 10080, timing });
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrences = () =>
			prisma.assignedTask.findMany({
				where: { occurrenceScheduleId: schedule.id },
				orderBy: { schedulePosition: "asc" },
			});
		const [first, second] = await occurrences();
		await manage.saveTiming({
			householdId,
			id: first.id,
			scope: "occurrence",
			timing,
			occurrenceAssignee: { memberId: null },
		});
		await manage.update({ householdId, id: source.id, assigneeId: "approver" });
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		expect(await occurrences()).toMatchObject([
			{ id: first.id, assignedToId: null },
			{ id: second.id, assignedToId: "approver" },
		]);
	});
});

test("fixed turns and the series default stay Open after an observed departure and rejoin", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 10080,
			timing: { ...emptyTiming, show: "2026-11-24T18:00" },
		});
		await prisma.householdMember.delete({ where: { householdId_userId: { householdId, userId: "doer" } } });
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		await prisma.householdMember.create({ data: { householdId, userId: "doer" } });
		jest.setSystemTime(new Date("2026-12-15T06:00:00Z"));
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		const fresh = await prisma.assignedTask.findUniqueOrThrow({ where: { id: source.id } });
		const turns = await prisma.assignedTask.findMany({
			where: { occurrenceSchedule: { sourceId: source.id } },
			orderBy: { schedulePosition: "asc" },
		});
		expect(fresh.assignedToId).toBeNull();
		expect(turns).toEqual(
			expect.arrayContaining([expect.objectContaining({ schedulePosition: 3, assignedToId: null })]),
		);
		expect(turns.every((turn) => turn.assignedToId === null)).toBe(true);
	});
});

test("direct completion retires a departed fixed assignee and refreshes upcoming turns from a stale board", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 10080,
			timing: { ...emptyTiming, show: "2026-11-24T18:00" },
		});
		const series = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const turn = (position: number) =>
			prisma.assignedTask.findUniqueOrThrow({
				where: {
					occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: series.id, schedulePosition: position },
				},
			});
		jest.setSystemTime(new Date("2026-12-01T06:00:00Z"));
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		const expired = await turn(0);
		const fulfilled = await turn(1);
		const earlier = await manage.complete({ householdId, id: fulfilled.id });
		const current = await turn(2);
		const upcoming = await turn(3);
		expect([current.assignedToId, upcoming.assignedToId]).toEqual(["doer", "doer"]);

		await prisma.householdMember.delete({ where: { householdId_userId: { householdId, userId: "doer" } } });
		jest.setSystemTime(new Date("2026-12-08T06:00:00Z"));
		const { entry } = await manage.complete({ householdId, id: current.id });
		expect(entry.assignedTaskId).toBe(current.id);
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({
			assignedToId: null,
		});
		expect(await turn(2)).toMatchObject({ id: current.id, assignedToId: null });
		expect(await turn(3)).toEqual({ ...upcoming, assignedToId: null });
		expect(await turn(0)).toEqual(expired);
		expect(await turn(1)).toEqual(fulfilled);
		expect(await prisma.pointLog.findUniqueOrThrow({ where: { id: earlier.entry.id } })).toMatchObject({
			assignedTaskId: fulfilled.id,
		});

		await prisma.householdMember.create({ data: { householdId, userId: "doer" } });
		jest.setSystemTime(new Date("2026-12-22T06:00:00Z"));
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		expect(await turn(3)).toMatchObject({ assignedToId: null });
		expect(await turn(4)).toMatchObject({ assignedToId: null });
	});
});

test("rotation reminder previews follow each turn and delivery reads the reassigned occurrence", async () => {
	await withTaskClock("2026-11-23T20:00:00Z", async () => {
		const recipient = await reminderSetup();
		const { series, memberIds, occurrence } = await setupRotation(["approver", "doer"]);
		const edit = {
			...series,
			position: 0,
			reminder: { mode: "DEADLINE" as const, minutes: 660 },
		};
		expect(await manage.previewTiming(edit)).toMatchObject({
			timing: { reminder: { at: new Date(reminderDue), recipient: { name: "Alex" } } },
			following: { reminder: { recipient: { name: "Sam" } } },
		});
		const swapped = { ...edit, rotationMemberIds: [...series.rotationMemberIds].reverse() };
		expect(await manage.previewTiming(swapped)).toMatchObject({
			timing: { reminder: { recipient: { name: "Sam" } } },
			following: { reminder: { recipient: { name: "Alex" } } },
		});
		await manage.saveTiming(edit);
		const first = await occurrence(0);
		const override = {
			householdId,
			id: first.id,
			scope: "occurrence" as const,
			timing: series.timing,
			occurrenceAssignee: { memberId: memberIds.get("doer") ?? "" },
		};
		expect(await manage.previewTiming(override)).toMatchObject({
			timing: { reminder: { at: new Date(reminderDue), recipient: { name: "Sam" } } },
		});
		await manage.saveTiming(override);
		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush();
		await runTaskReminderTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		const delivery = await prisma.scheduledPushDelivery.findFirstOrThrow({ include: { items: true } });
		expect(delivery.membershipId).toBe(recipient.id);
		expect(delivery.items.map(({ taskId }) => taskId)).toEqual([first.id]);
	});
});

test("rotation falls back on membership removal, keeps recorded provenance, and goes Open when the roster is gone", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { memberIds, occurrence } = await setupRotation(["doer", "outsider"]);
		const first = await occurrence(0);
		jest.setSystemTime(new Date("2026-11-24T05:00:00Z"));
		const { entry } = await manage.complete({ householdId, id: first.id });
		await prisma.householdMember.delete({ where: { id: memberIds.get("doer") } });
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		expect(await occurrence(0)).toMatchObject({ id: first.id, assignedToId: "doer" });

		await approval.updateStatus({ id: entry.id, action: "reject" });
		expect((await getDashboardData("approver", householdId)).assignedTasks).toMatchObject([
			{ id: first.id, group: "others", assigneeId: "outsider" },
		]);
		// This is also the value a reminder reads after refreshing its occurrences.
		expect(await occurrence(0)).toMatchObject({ id: first.id, assignedToId: "outsider" });
		await approval.updateStatus({ id: entry.id, action: "resubmit" });
		const done = await getWeekViewData({
			householdId,
			userId: "all",
			timeZone: "Pacific/Auckland",
			dateFormat: "DMY",
			timeFormat: "H24",
			range: {
				start: new Date("2026-11-24T00:00:00Z"),
				end: new Date("2026-11-25T00:00:00Z"),
				labelKey: "calendarWeek",
			},
		});
		expect(done.timeline).toMatchObject([{ id: entry.id, assignedTaskId: first.id, assignedTo: { id: "doer" } }]);

		await prisma.householdMember.delete({ where: { id: memberIds.get("outsider") } });
		await prisma.householdMember.create({ data: { householdId, userId: "doer" } });
		jest.setSystemTime(new Date("2026-12-01T05:00:00Z"));
		const second = await occurrence(1);
		expect((await getDashboardData("approver", householdId)).assignedTasks).toMatchObject([
			{ id: second.id, group: "open", assigneeId: null },
		]);
		expect(await occurrence(1)).toMatchObject({ id: second.id, assignedToId: null });
		expect(await occurrence(0)).toMatchObject({ id: first.id, assignedToId: "outsider" });
	});
});

test.each(["direct completion", "Quick log"] as const)(
	"late %s preserves a closed rotation turn's assignee",
	async (flow) => {
		await withTaskClock("2026-11-23T21:00:00Z", async () => {
			const { memberIds, occurrence } = await setupRotation(["approver", "doer"]);
			const performedAt = new Date("2026-11-24T06:00:00Z");
			const first = await occurrence(0);
			const second = await occurrence(1);
			expect(first.assignedToId).toBe("approver");

			jest.setSystemTime(new Date("2026-12-01T06:00:00Z"));
			await prisma.householdMember.delete({ where: { id: memberIds.get("approver") } });
			const logDirectly = async () => {
				const input = { householdId, id: second.id, performedAt };
				const expectedTarget = await complete.previewLateCompletion(input);
				expect(expectedTarget).toMatchObject({ id: first.id, assigneeId: "approver" });
				return complete.complete({ ...input, expectedTarget });
			};
			const { entry } =
				flow === "direct completion"
					? await logDirectly()
					: await ownLogs.create({ householdId, type: "preset", presetId: "preset", performedAt });
			expect(entry).toMatchObject({ assignedTaskId: first.id, performedAt });
			expect(await occurrence(0)).toMatchObject({ assignedToId: "approver" });
			expect(await occurrence(1)).toMatchObject({ assignedToId: "doer" });

			const done = await getWeekViewData({
				householdId,
				userId: "all",
				timeZone: "Pacific/Auckland",
				dateFormat: "DMY",
				timeFormat: "H24",
				range: {
					start: new Date("2026-11-24T00:00:00Z"),
					end: new Date("2026-11-25T00:00:00Z"),
					labelKey: "calendarWeek",
				},
			});
			expect(done.timeline).toMatchObject([{ id: entry.id, assignedTaskId: first.id, assignedTo: { id: "approver" } }]);
		});
	},
);

test("rotation edits start at the next position and timing-only edits preserve the rotation phase and exceptions", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence } = await setupRotation();
		const first = await occurrence(0);
		jest.setSystemTime(new Date("2026-11-24T06:00:00Z"));
		const next = (await manage.timingDetails(series)).series;
		expect(next?.position).toBe(1);
		const edit = { ...series, position: 1, timing: next?.local ?? emptyTiming };
		await expect(manage.saveTiming({ ...edit, rotationMemberIds: ["outsider", "doer"] })).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		await expect(
			manage.saveTiming({ ...edit, rotationMemberIds: [series.rotationMemberIds[0], series.rotationMemberIds[0]] }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		const second = await occurrence(1);
		await manage.saveTiming({
			householdId,
			id: second.id,
			scope: "occurrence",
			timing: edit.timing,
			occurrenceAssignee: { memberId: memberIds.get("approver") ?? "" },
		});
		await manage.saveTiming({ ...edit, rotationMemberIds: [...series.rotationMemberIds].reverse() });
		expect(await occurrence(0)).toEqual(first);
		expect(await occurrence(1)).toMatchObject({ id: second.id, assignedToId: "approver", dueAt: second.dueAt });

		jest.setSystemTime(new Date("2026-12-01T06:00:00Z"));
		const later = (await manage.timingDetails(series)).series;
		expect(later?.position).toBe(2);
		await manage.saveTiming({
			...series,
			position: 2,
			timing: { ...emptyTiming, show: "2026-12-08T16:00", by: "2026-12-09T07:00" },
			rotationMemberIds: undefined,
		});
		expect(await occurrence(2)).toMatchObject({ assignedToId: "approver", availableAt: new Date("2026-12-08T03:00Z") });
		expect(await occurrence(3)).toMatchObject({ assignedToId: "doer" });
	});
});

test("recaps default off, follow the next saved time, and never backfill a newly enabled slot", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		await reminderSetup();
		await makeTask();
		const sender = fakePush();
		const tick = () => runTaskRecapTick({ sender });
		const save = (frequency: "OFF" | "DAILY" | "WEEKLY", time?: string, day?: number) =>
			notifications.updatePreferences({ householdId, recap: { frequency, time, day } });

		expect(await notifications.preferences({ householdId })).toMatchObject({
			recapFrequency: "OFF",
			recapFollowOpen: false,
			recapTimeZone: null,
		});
		await save("DAILY", "20:00");
		await save("DAILY", "21:00");
		jest.setSystemTime(new Date("2026-11-24T07:00:00Z"));
		await tick();
		await save("OFF");
		jest.setSystemTime(new Date("2026-11-24T08:00:00Z"));
		await tick();
		jest.setSystemTime(new Date("2026-11-24T08:10:00Z"));
		await save("DAILY");
		await tick();
		expect(sender).not.toHaveBeenCalled();

		jest.setSystemTime(new Date("2026-11-25T08:00:00Z"));
		await tick();
		expect(sender).toHaveBeenCalledTimes(1);
		expect(sender.mock.calls[0][1].title).toBe("Daily task recap");

		await save("DAILY", "21:15");
		jest.setSystemTime(new Date("2026-11-25T08:15:00Z"));
		await tick();
		expect(sender).toHaveBeenCalledTimes(1);

		await save("WEEKLY", "21:00", 5);
		jest.setSystemTime(new Date("2026-11-26T08:00:00Z"));
		await tick();
		expect(sender).toHaveBeenCalledTimes(1);
		jest.setSystemTime(new Date("2026-11-27T08:00:00Z"));
		await tick();
		expect(sender).toHaveBeenCalledTimes(2);
		expect(sender.mock.calls[1][1].title).toBe("Weekly task recap");
	});
});

test.each([
	["SKIPPED", "21:00", "08:00"],
	["FAILED", "21:00", "08:00"],
	["RETRY", "20:15", "07:15"],
] as const)(
	"after a %s slot at 20:00 a recap explicitly moved to %s can use the same period",
	async (firstStatus, time, dueUtc) => {
		await withTaskClock("2026-11-24T06:00:00Z", async () => {
			await reminderSetup();
			await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY" } });
			const oldTask = firstStatus === "SKIPPED" ? null : await makeTask();
			const sender = fakePush();
			if (firstStatus !== "SKIPPED") sender.mockResolvedValueOnce(firstStatus);
			jest.setSystemTime(new Date(reminderDue));
			await runTaskRecapTick({ sender });
			const original = await prisma.scheduledPushDelivery.findFirstOrThrow({ where: { kind: TASK_RECAP_KIND } });
			expect(original.status).toBe(firstStatus);
			const attempted = firstStatus === "SKIPPED" ? 0 : 1;
			expect(sender).toHaveBeenCalledTimes(attempted);

			await notifications.updatePreferences({ householdId, recap: { time } });
			jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
			await runTaskRecapTick({ sender });
			expect(sender).toHaveBeenCalledTimes(attempted);
			if (oldTask) await makeLog(oldTask);
			const task = await makeTask();

			jest.setSystemTime(new Date(`2026-11-24T${dueUtc}:00Z`));
			await runTaskRecapTick({ sender });
			await runTaskRecapTick({ sender });
			expect(sender).toHaveBeenCalledTimes(attempted + 1);
			expect(
				await prisma.scheduledPushDelivery.findMany({ where: { kind: TASK_RECAP_KIND }, include: { items: true } }),
			).toMatchObject([
				{ periodKey: original.periodKey, scheduledAt: new Date(), status: "SENT", items: [{ taskId: task.id }] },
			]);
		});
	},
);

test.each(["SENT", "AMBIGUOUS"] as const)(
	"a %s device seals the period even when another device can retry",
	async (outcome) => {
		await withTaskClock("2026-11-24T06:00:00Z", async () => {
			await reminderSetup();
			await prisma.pushSubscription.create({
				data: { id: "other", endpoint: "https://push.invalid/other", userId: "doer", p256dh: "fake", auth: "fake" },
			});
			await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY" } });
			await makeTask();
			const sender = fakePush("RETRY").mockResolvedValueOnce(outcome);
			jest.setSystemTime(new Date(reminderDue));
			await runTaskRecapTick({ sender });
			expect(await prisma.scheduledPushDelivery.findFirstOrThrow({ where: { kind: TASK_RECAP_KIND } })).toMatchObject({
				status: "RETRY",
			});
			await notifications.updatePreferences({ householdId, recap: { time: "21:00" } });
			jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
			await runTaskRecapTick({ sender });
			jest.setSystemTime(new Date("2026-11-24T08:00:00Z"));
			await runTaskRecapTick({ sender });
			expect(sender).toHaveBeenCalledTimes(2);
			expect(await prisma.scheduledPushDelivery.findFirstOrThrow({ where: { kind: TASK_RECAP_KIND } })).toMatchObject({
				scheduledAt: new Date(reminderDue),
			});
		});
	},
);

test.each(["opt out", "leave", "stop following Open", "complete", "enter quiet hours", "expire"])(
	"a recap does not disclose a task when the recipient can %s while translation loads",
	async (change) => {
		await withTaskClock("2026-11-24T06:00:00Z", async () => {
			const member = await reminderSetup();
			const task = await makeTask({ assignedToId: null });
			await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY", followOpen: true } });
			const sender = fakePush();
			const translate = await getServerT();
			const whileLoading = jest.fn(async () => {
				switch (change) {
					case "opt out":
						await notifications.updatePreferences({ householdId, recap: { frequency: "OFF" } });
						break;
					case "leave":
						await prisma.householdMember.delete({ where: { id: member.id } });
						break;
					case "stop following Open":
						await notifications.updatePreferences({ householdId, recap: { followOpen: false } });
						break;
					case "complete":
						await makeLog(task, { status: "PENDING" });
						break;
					case "enter quiet hours":
						await notifications.updatePreferences({ householdId, quietHours: { from: "20:00", until: "08:00" } });
						break;
					case "expire":
						jest.setSystemTime(new Date("2026-11-24T07:30:00Z"));
						break;
				}
				return translate;
			});
			jest.mocked(getServerT).mockImplementationOnce(whileLoading);
			jest.setSystemTime(new Date(reminderDue));
			await runTaskRecapTick({ sender });
			expect(whileLoading).toHaveBeenCalledTimes(1);
			expect(sender).not.toHaveBeenCalled();
		});
	},
);

test("a recap resolved across midnight sends once for the intended date", async () => {
	await withTaskClock("2027-03-28T00:55:00Z", async () => {
		const member = await reminderSetup();
		await makeTask({ isRecurring: false });
		await prisma.notificationPreference.update({
			where: { membershipId: member.id },
			data: { recapFrequency: "DAILY", recapTime: "23:45", recapTimeZone: "America/Godthab" },
		});
		const sender = fakePush();
		const tick = async (date: string) => {
			jest.setSystemTime(new Date(date));
			await runTaskRecapTick({ sender });
		};
		await tick("2027-03-28T00:59:59Z");
		expect(sender).not.toHaveBeenCalled();
		await tick("2027-03-28T01:10:00Z");
		await tick("2027-03-28T01:11:00Z");
		await tick("2027-03-28T12:00:00Z");
		expect(sender).toHaveBeenCalledTimes(1);
		expect(sender.mock.calls[0][2]).toBe(1200);
		expect(await prisma.scheduledPushDelivery.findMany({ where: { kind: TASK_RECAP_KIND } })).toMatchObject([
			{ periodKey: "DAILY:2027-03-27", status: "SENT" },
		]);
	});
});

test("weekly recaps select current actionable work and retain an authorized link to that set", async () => {
	await withTaskClock("2026-11-24T05:00:00Z", async () => {
		const member = await reminderSetup({ taskReminders: false });
		await notifications.updatePreferences({
			householdId,
			recap: { frequency: "WEEKLY", day: 2, time: "07:00", timeZone: "UTC" },
		});
		await notifications.updatePreferences({ householdId, recap: { frequency: "WEEKLY", followOpen: true } });

		const weekly = await makeTask({ cadenceIntervalMinutes: 10080, cadenceTarget: 2 });
		await makeLog(weekly, { createdAt: new Date("2026-11-22T05:00:00Z") });
		await makeLog(weekly, { createdAt: new Date("2026-11-23T05:00:00Z") });
		await makeLog(weekly, {
			createdAt: new Date("2026-11-23T06:00:00Z"),
			performedAt: new Date("2026-11-22T06:00:00Z"),
		});
		const open = await makeTask({ assignedToId: null, isRecurring: false });
		await prisma.taskReminder.create({ data: { taskId: open.id, mode: "OFF" } });
		await makeTask({ assignedToId: "approver" });
		await makeTask({ availableAt: new Date("2026-11-23T05:00:00Z") });
		await makeTask({ intendedAt: new Date("2026-11-24T08:00:00Z") });
		await makeTask({ dueAt: new Date("2026-11-24T08:00:00Z") });
		await makeTask({ expiresAt: new Date("2026-11-24T08:00:00Z") });
		await makeTask({ archivedAt: new Date() });
		await makeTask({ assignedAt: new Date("2026-11-25T00:00:00Z") });
		await oneOffReminder();
		const fulfilled = await makeTask();
		await makeLog(fulfilled);
		const pending = await makeTask({ cadenceTarget: 2 });
		await makeLog(pending, { status: "PENDING" });

		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush();
		await Promise.all([runTaskRecapTick({ sender }), runTaskRecapTick({ sender })]);
		await runTaskRecapTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		const delivery = await prisma.scheduledPushDelivery.findFirstOrThrow({
			where: { kind: TASK_RECAP_KIND },
			include: { items: true },
		});
		expect(delivery).toMatchObject({
			membershipId: member.id,
			periodKey: "WEEKLY:2026-11-23",
			status: "SENT",
		});
		expect(delivery.items.map(({ taskId }) => taskId).sort()).toEqual([open.id, weekly.id].sort());
		const payload = sender.mock.calls[0][1];
		expect(payload).toMatchObject({
			title: "Weekly task recap",
			body: "Vacuum (1 of 2 this week)\nVacuum\n2 done this week",
			url: `/${householdId}/tasks?userId=doer&reminder=${delivery.id}#reminded-tasks`,
		});
		expect(readReminderSignInHref(payload.url ?? null)).toBe(payload.url);

		const load = (actingUserId = "doer") =>
			getTasksTodoPageData({
				householdId,
				actingUserId,
				userId: "doer",
				reminderId: delivery.id,
				timeZone: "Pacific/Auckland",
			});
		expect((await load()).remindedEntries).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: weekly.id, progress: 1 }),
				expect.objectContaining({ id: open.id }),
			]),
		);
		expect((await load("approver")).remindedEntries).toBeNull();
		await complete.complete({ householdId, id: open.id });
		expect((await load()).remindedEntries?.map(({ id }) => id)).toEqual([weekly.id]);
		jest.setSystemTime(new Date("2026-11-29T20:00:00Z"));
		expect((await load()).remindedEntries).toEqual([]);
	});
});

test("recaps skip no-action weeks, quiet hours in household time, and expired windows", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		await reminderSetup({ quietFrom: "20:30", quietUntil: "06:00" });
		await notifications.updatePreferences({
			householdId,
			recap: { frequency: "WEEKLY", day: 2, time: "07:00", timeZone: "UTC" },
		});
		const open = await makeTask({ assignedToId: null });
		const finished = await makeTask();
		await makeLog(finished);
		const sender = fakePush();
		const tick = () => runTaskRecapTick({ sender });
		jest.setSystemTime(new Date(reminderDue));
		await tick(); // The completed work alone must produce no recap.

		await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY", time: "07:30" } });
		await prisma.assignedTask.update({ where: { id: open.id }, data: { assignedToId: "doer" } });
		jest.setSystemTime(new Date("2026-11-24T07:30:00Z"));
		await tick(); // 20:30 in Auckland, even though the recap's zone is UTC.

		await notifications.updatePreferences({ householdId, quietHours: null });
		jest.setSystemTime(new Date("2026-11-27T08:00:00Z"));
		await tick();
		expect(sender).not.toHaveBeenCalled();
		expect(
			await prisma.scheduledPushDelivery.findMany({
				where: { kind: TASK_RECAP_KIND },
				orderBy: { scheduledAt: "asc" },
			}),
		).toMatchObject([
			{ periodKey: "WEEKLY:2026-11-23", status: "SKIPPED" },
			{ periodKey: "DAILY:2026-11-24", status: "SKIPPED" },
		]);
	});
});

test("recap retries revalidate completion and opt-in with the same delivery contract as reminders", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		await reminderSetup();
		const task = await makeTask();
		await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY" } });

		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush("RETRY");
		await runTaskRecapTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);
		await notifications.updatePreferences({ householdId, recap: { frequency: "OFF" } });
		jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
		await runTaskRecapTick({ sender });
		expect(sender).toHaveBeenCalledTimes(1);

		await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY" } });
		jest.setSystemTime(new Date("2026-11-25T07:00:00Z"));
		await runTaskRecapTick({ sender });
		expect(sender).toHaveBeenCalledTimes(2);
		expect((await quickLog()).entry).toMatchObject({ assignedTaskId: task.id, status: "PENDING" });
		jest.setSystemTime(new Date("2026-11-25T07:01:00Z"));
		await runTaskRecapTick({ sender });
		expect(sender).toHaveBeenCalledTimes(2);
	});
});

test("expiring recap retries preserves an accepted device and settles the rejected device", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		await reminderSetup();
		await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY" } });
		await makeTask({ isRecurring: false });
		await prisma.pushSubscription.create({
			data: { id: "accepted", endpoint: "https://push.invalid/accepted", userId: "doer", p256dh: "fake", auth: "fake" },
		});
		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush().mockImplementation(async ({ id }) => (id === "accepted" ? "SENT" : "RETRY"));
		await runTaskRecapTick({ sender });
		const where = { kind: TASK_RECAP_KIND };
		expect(await prisma.scheduledPushDelivery.findFirst({ where })).toMatchObject({
			status: "RETRY",
			retryAt: expect.any(Date),
		});
		jest.setSystemTime(new Date("2026-11-24T07:30:00Z"));
		await runTaskRecapTick({ sender });
		expect(sender).toHaveBeenCalledTimes(2);
		expect(
			await prisma.scheduledPushDelivery.findFirst({
				where,
				include: { devices: { orderBy: { subscriptionId: "asc" } } },
			}),
		).toMatchObject({
			status: "SENT",
			retryAt: null,
			devices: [
				{ subscriptionId: "accepted", status: "SENT", retryAt: null },
				{ subscriptionId: "device", status: "SKIPPED", retryAt: null },
			],
		});
	});
});

test("a mixed-device recap retry retains the first link and narrows the new link", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		await reminderSetup();
		await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY" } });
		const short = await makeTask({ isRecurring: false });
		const remaining = await makeTask({ isRecurring: false });
		await prisma.pushSubscription.create({
			data: { id: "accepted", endpoint: "https://push.invalid/accepted", userId: "doer", p256dh: "fake", auth: "fake" },
		});
		jest.setSystemTime(new Date(reminderDue));
		const sender = fakePush().mockImplementation(async ({ id }) => (id === "accepted" ? "SENT" : "RETRY"));
		await runTaskRecapTick({ sender });
		const originalHref = sender.mock.calls[0][1].url;
		expect(sender).toHaveBeenCalledTimes(2);
		const { entry } = await complete.complete({ householdId, id: short.id });
		jest.setSystemTime(new Date("2026-11-24T07:01:00Z"));
		const retry = fakePush();
		await runTaskRecapTick({ sender: retry });
		expect(retry).toHaveBeenCalledTimes(1);
		const [device, retryPayload] = retry.mock.calls[0];
		expect(device.id).toBe("device");
		expect(retryPayload.url).not.toBe(originalHref);
		await ownLogs.updateStatus({ id: entry.id, action: "revert" });
		const linkedTasks = async (href: string | undefined, actingUserId = "doer") => {
			if (!href) throw new Error("Expected a recap link");
			const { searchParams } = new URL(href, "https://tskr.invalid");
			const data = await getTasksTodoPageData({
				householdId,
				actingUserId,
				userId: "doer",
				reminderId: searchParams.get("reminder"),
				reminderSelection: searchParams.get("selection") ?? undefined,
				timeZone: "Pacific/Auckland",
			});
			return data.remindedEntries?.map(({ id }) => id).sort() ?? null;
		};
		expect(await linkedTasks(originalHref)).toEqual([short.id, remaining.id].sort());
		expect(await linkedTasks(retryPayload.url)).toEqual([remaining.id]);
		expect(await linkedTasks(retryPayload.url, "approver")).toBeNull();
	});
});

test("the existing server startup worker sends recaps and individual reminders through the fake transport", async () => {
	await withTaskClock(
		"2026-11-24T06:00:00Z",
		async () => {
			await reminderSetup();
			await makeTask();
			await oneOffReminder();
			await notifications.updatePreferences({ householdId, recap: { frequency: "DAILY" } });
			jest.setSystemTime(new Date(reminderDue));

			const pushConfigured = jest.mocked(isPushConfigured);
			const transport = jest.mocked(sendSubscriptionPush);
			const originalTransport = transport.getMockImplementation();
			pushConfigured.mockReturnValue(true);
			transport.mockClear().mockResolvedValue("SENT");
			const previousRuntime = process.env.NEXT_RUNTIME;
			const previousWorker = process.env.TSKR_SCHEDULED_PUSH_WORKER;
			process.env.NEXT_RUNTIME = "nodejs";
			process.env.TSKR_SCHEDULED_PUSH_WORKER = "1";
			try {
				await register();
				const getSentCount = () => prisma.scheduledPushDelivery.count({ where: { status: "SENT" } });
				const deadline = performance.now() + 2_000;
				while ((await getSentCount()) < 2 && performance.now() < deadline) {
					await new Promise<void>((resolve) => setImmediate(resolve));
				}
				expect(await getSentCount()).toBe(2);
				expect(transport.mock.calls.map(([, payload]) => payload.title)).toEqual(["Task reminder", "Daily task recap"]);
			} finally {
				if (previousRuntime === undefined) delete process.env.NEXT_RUNTIME;
				else process.env.NEXT_RUNTIME = previousRuntime;
				if (previousWorker === undefined) delete process.env.TSKR_SCHEDULED_PUSH_WORKER;
				else process.env.TSKR_SCHEDULED_PUSH_WORKER = previousWorker;
				pushConfigured.mockReturnValue(false);
				if (originalTransport) transport.mockImplementation(originalTransport);
			}
		},
		{ fakeTimeouts: true },
	);
});

test("task details moves a daily occurrence to tomorrow, and rejected timing carries its reason", async () => {
	await withTaskClock("2026-11-24T04:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 1440,
			timing: { ...emptyTiming, by: "2026-11-25T18:00" },
		});
		const stored = () =>
			prisma.assignedTask.findFirstOrThrow({
				where: { occurrenceSchedule: { sourceId: source.id } },
				orderBy: { schedulePosition: "asc" },
			});
		const first = await stored();
		const input = { householdId, id: first.id, scope: "occurrence" as const };
		// Build the request the way the form does: Show on To do stays empty and folded.
		const draft = async (by: string) => {
			const { occurrence } = await manage.timingDetails({ householdId, id: first.id });
			if (!occurrence?.local.show) throw new Error("Expected a stored opening");
			const shown = foldDefaultOpening(occurrence.local, true);
			expect(shown.show).toBeNull();
			const kept = { local: occurrence.local.show, timeZone: occurrence.timeZone, cutoff: occurrence.timing.expiresAt };
			return { stored: occurrence.local, timing: withDefaultOpening({ ...shown, by }, true, kept) };
		};
		const instant = (local: string) =>
			new Date(Temporal.ZonedDateTime.from(`${local}[Pacific/Auckland]`).epochMilliseconds);
		expect(first).toMatchObject({
			availableAt: instant("2026-11-25T00:00"),
			expiresAt: instant("2026-11-26T00:00"),
			hasExplicitExpiry: false,
		});

		// A later deadline inside the occurrence's window leaves its opening and cutoff alone.
		const sameDay = await draft("2026-11-25T22:00");
		expect(sameDay.timing.show).toBe(sameDay.stored.show);
		await manage.saveTiming({ ...input, timing: sameDay.timing });
		expect(await stored()).toMatchObject({
			availableAt: first.availableAt,
			dueAt: instant("2026-11-25T22:00"),
			expiresAt: first.expiresAt,
		});

		// Past the cutoff, the stored opening can no longer be kept, so the form moves it with the deadline.
		const tomorrow = await draft("2026-11-26T18:00");
		await expect(
			manage.saveTiming({ ...input, timing: { ...tomorrow.timing, show: tomorrow.stored.show } }),
		).rejects.toMatchObject({ code: "BAD_REQUEST", cause: { appErrorCode: "TASK_TIMING_PAST_CUTOFF" } });
		expect(tomorrow.timing.show).toBe("2026-11-26T00:00");
		await manage.saveTiming({ ...input, timing: tomorrow.timing });
		expect(await stored()).toMatchObject({
			id: first.id,
			availableAt: instant("2026-11-26T00:00"),
			dueAt: instant("2026-11-26T18:00"),
			expiresAt: instant("2026-11-27T00:00"),
			occurrenceOverridden: true,
		});

		const series = { householdId, id: source.id, scope: "series" as const, interval: 1440 as const };
		const { series: next } = await manage.timingDetails({ householdId, id: source.id });
		if (!next) throw new Error("Expected an upcoming occurrence");
		await expect(
			manage.saveTiming({ ...series, position: next.position + 1, timing: next.local }),
		).rejects.toMatchObject({ cause: { appErrorCode: "TASK_TIMING_SERIES_CHANGED" } });
		await expect(
			manage.previewTiming({ ...series, position: next.position, timing: { ...emptyTiming, by: "2026-11-20T18:00" } }),
		).rejects.toMatchObject({ cause: { appErrorCode: "TASK_TIMING_PAST" } });
		await expect(
			manage.previewTiming({ ...series, position: next.position, timing: emptyTiming }),
		).rejects.toMatchObject({ cause: { appErrorCode: "TASK_TIMING_NEEDS_TIME" } });
		await expect(
			manage.previewTiming({
				...series,
				position: next.position,
				timing: next.local,
				reminder: { mode: "DEADLINE", minutes: 60, openRecipientMemberId: "missing" },
			}),
		).rejects.toMatchObject({ cause: { appErrorCode: "TASK_TIMING_REMINDER_NEEDS_RECIPIENT" } });
		await expect(manage.skipOccurrence({ householdId, id: source.id })).rejects.toMatchObject({
			cause: { appErrorCode: "TASK_TIMING_NOT_SKIPPABLE" },
		});
	});
});

const weeklySeries = (id: string) => ({
	householdId,
	id,
	scope: "series" as const,
	interval: 10080 as const,
	timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
});

const membershipIds = async () =>
	new Map((await prisma.householdMember.findMany({ where: { householdId } })).map((row) => [row.userId, row.id]));

test("a Who-only series change sets the fixed default from the next turn without a new version", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await manage.saveTiming(weeklySeries(source.id));
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrence = (schedulePosition: number) =>
			prisma.assignedTask.findUniqueOrThrow({
				where: { occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: schedule.id, schedulePosition } },
			});
		const versions = () => prisma.taskScheduleVersion.findMany({ where: { scheduleId: schedule.id } });
		jest.setSystemTime(new Date("2026-11-24T06:00:00Z"));
		const { series } = await manage.timingDetails({ householdId, id: source.id });
		if (!series) throw new Error("Expected series details");
		expect(series.position).toBe(1);
		const before = await versions();
		const members = await membershipIds();
		const edit = {
			...weeklySeries(source.id),
			position: series.position,
			timing: series.local,
			defaultAssigneeMemberId: members.get("approver") ?? "",
		};
		await expect(complete.saveTiming(edit)).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(manage.saveTiming({ ...edit, defaultAssigneeMemberId: "missing" })).rejects.toMatchObject({
			cause: { appErrorCode: "TASK_TIMING_MEMBERS" },
		});
		const expected = {
			assignedToId: "approver",
			defaultAssigneeId: "approver",
			timing: { position: 1, assignedToId: "approver" },
			following: { position: 2, assignedToId: "approver" },
		};
		expect(await manage.previewTiming(edit)).toMatchObject(expected);
		expect(await manage.saveTiming(edit)).toMatchObject(expected);
		expect(await versions()).toEqual(before);
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({
			assignedToId: "approver",
		});
		expect(await occurrence(0)).toMatchObject({ assignedToId: "doer" });
		expect(await occurrence(1)).toMatchObject({ assignedToId: "approver" });
		expect(await occurrence(2)).toMatchObject({ assignedToId: "approver" });

		// Open from the next turn, still without a new version row.
		await manage.saveTiming({ ...edit, defaultAssigneeMemberId: null });
		expect(await versions()).toEqual(before);
		expect(await occurrence(1)).toMatchObject({ assignedToId: null });
		expect(await occurrence(0)).toMatchObject({ assignedToId: "doer" });
		expect((await manage.timingDetails({ householdId, id: source.id })).defaultAssigneeId).toBeNull();
	});
});

test("a fixed default is rejected while the series takes turns, and accepted when the turns stop", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence } = await setupRotation();
		const { series: details } = await manage.timingDetails({ householdId, id: series.id });
		if (!details) throw new Error("Expected series details");
		const edit = {
			...series,
			position: details.position,
			timing: details.local,
			defaultAssigneeMemberId: memberIds.get("approver") ?? "",
		};
		const { rotationMemberIds: _, ...withoutRotation } = edit;
		await expect(manage.saveTiming(withoutRotation)).rejects.toMatchObject({
			cause: { appErrorCode: "TASK_TIMING_UNAVAILABLE" },
		});
		await expect(manage.previewTiming(edit)).rejects.toMatchObject({
			cause: { appErrorCode: "TASK_TIMING_UNAVAILABLE" },
		});
		await manage.saveTiming({ ...edit, rotationMemberIds: null });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: series.id } })).toMatchObject({
			assignedToId: "approver",
		});
		expect(await occurrence(0)).toMatchObject({ assignedToId: "approver" });
		expect(await occurrence(1)).toMatchObject({ assignedToId: "approver" });
		expect((await manage.timingDetails({ householdId, id: series.id })).series).toMatchObject({
			rotationMemberIds: null,
			rotationNextIndex: null,
			rotationReach: null,
		});
	});
});

test("a one-off with logs and a flexible repeat can change their assignee without changing timing", async () => {
	await withTaskClock("2026-11-24T05:00:00Z", async () => {
		const members = await membershipIds();
		const oneOff = await makeTask({ isRecurring: false });
		await makeLog(oneOff, { status: "REJECTED" });
		const change = {
			householdId,
			id: oneOff.id,
			scope: "occurrence" as const,
			timing: emptyTiming,
			defaultAssigneeMemberId: members.get("approver") ?? "",
		};
		await expect(
			manage.saveTiming({
				...change,
				defaultAssigneeMemberId: undefined,
				timing: { ...emptyTiming, by: "2026-11-25T18:00" },
			}),
		).rejects.toMatchObject({ cause: { appErrorCode: "TASK_TIMING_LOCKED" } });
		await expect(complete.saveTiming(change)).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(await manage.previewTiming(change)).toMatchObject({
			assignedToId: "approver",
			defaultAssigneeId: "approver",
		});
		await manage.saveTiming(change);
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: oneOff.id } })).toMatchObject({
			assignedToId: "approver",
			availableAt: null,
			dueAt: null,
		});
		await manage.saveTiming({ ...change, defaultAssigneeMemberId: null });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: oneOff.id } })).toMatchObject({
			assignedToId: null,
		});

		const flexible = await makeTask({ cadenceIntervalMinutes: 10080 });
		const flexibleChange = { ...change, id: flexible.id, scope: "flexible" as const };
		expect(await manage.saveTiming(flexibleChange)).toMatchObject({ assignedToId: "approver" });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: flexible.id } })).toMatchObject({
			assignedToId: "approver",
			isRecurring: true,
		});
		expect(await prisma.taskSchedule.count()).toBe(0);
	});
});

test("calendar occurrences reject a fixed default and keep their own reassignment", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await manage.saveTiming(weeklySeries(source.id));
		const first = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule: { sourceId: source.id } },
		});
		const { occurrence } = await manage.timingDetails({ householdId, id: first.id });
		if (!occurrence) throw new Error("Expected an occurrence");
		await expect(
			manage.saveTiming({
				householdId,
				id: first.id,
				scope: "occurrence",
				timing: occurrence.local,
				defaultAssigneeMemberId: null,
			}),
		).rejects.toMatchObject({ cause: { appErrorCode: "TASK_TIMING_UNAVAILABLE" } });
	});
});

test("task details expose the series template, next rotation index and each recipient's reach", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds } = await setupRotation();
		await prisma.notificationPreference.create({
			data: { membershipId: memberIds.get("doer") ?? "", taskReminders: true },
		});
		await prisma.notificationPreference.create({
			data: { membershipId: memberIds.get("approver") ?? "", taskReminders: true },
		});
		await prisma.pushSubscription.create({
			data: { userId: "doer", endpoint: "https://push.example.invalid/doer", p256dh: "key", auth: "auth" },
		});
		await prisma.pushSubscription.create({
			data: { userId: "outsider", endpoint: "https://push.example.invalid/outsider", p256dh: "key", auth: "auth" },
		});
		const { series: first } = await manage.timingDetails({ householdId, id: series.id });
		const reach = [
			{ memberId: memberIds.get("doer"), taskRemindersEnabled: true, hasPushDevice: true },
			{ memberId: memberIds.get("approver"), taskRemindersEnabled: true, hasPushDevice: false },
			{ memberId: memberIds.get("outsider"), taskRemindersEnabled: false, hasPushDevice: true },
		];
		expect(first).toMatchObject({
			position: 0,
			template: {
				opensLocal: "2026-11-24T18:00",
				atLocal: null,
				dueLocal: "2026-11-25T07:00",
				expiresLocal: null,
				anchorPosition: 0,
			},
			rotationNextIndex: 0,
			rotationReach: reach,
		});

		jest.setSystemTime(new Date("2026-12-01T06:00:00Z"));
		const { series: third } = await manage.timingDetails({ householdId, id: series.id });
		if (!third) throw new Error("Expected series details");
		expect(third).toMatchObject({ position: 2, rotationNextIndex: 2 });
		jest.setSystemTime(new Date("2026-12-08T06:00:00Z"));
		const { series: fourth } = await manage.timingDetails({ householdId, id: series.id });
		if (!fourth) throw new Error("Expected series details");
		expect(fourth).toMatchObject({ position: 3, rotationNextIndex: 0 });

		// Reminder recipients carry the same flags in details and previews.
		const edit = {
			...series,
			position: fourth.position,
			timing: fourth.local,
			reminder: { mode: "DEADLINE" as const, minutes: 60, openRecipientMemberId: null },
		};
		const preview = await manage.previewTiming(edit);
		expect(preview).toMatchObject({
			timing: {
				position: 3,
				assignedToId: "doer",
				reminder: {
					recipient: { memberId: memberIds.get("doer"), name: "Sam", taskRemindersEnabled: true, hasPushDevice: true },
				},
			},
			following: {
				position: 4,
				reminder: {
					recipient: { memberId: memberIds.get("approver"), taskRemindersEnabled: true, hasPushDevice: false },
				},
			},
			series: { position: 3, rotationReach: reach },
		});
		await manage.saveTiming(edit);
		expect((await manage.timingDetails({ householdId, id: series.id })).series).toMatchObject({
			timing: { reminder: { recipient: { memberId: memberIds.get("doer"), taskRemindersEnabled: true } } },
		});
	});
});

test("starting a converted one-off now makes its open first turn position 0", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await prisma.taskReminder.create({
			data: { taskId: source.id, mode: "EXPLICIT", explicitAt: new Date("2026-11-24T07:00:00Z") },
		});
		const edit = { ...weeklySeries(source.id), startNow: true };
		await manage.saveTiming(edit);
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({
			where: { sourceId: source.id },
			include: { versions: true },
		});
		expect(schedule.versions).toMatchObject([{ firstPosition: 0, anchorPosition: 0 }]);
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({
			cadenceEndsAt: new Date("2026-11-24T06:00:00Z"),
		});
		const first = await prisma.assignedTask.findUniqueOrThrow({
			where: { occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: schedule.id, schedulePosition: 0 } },
		});
		expect(first).toMatchObject({
			availableAt: new Date("2026-11-24T05:00:00Z"),
			dueAt: new Date("2026-11-24T18:00:00Z"),
			assignedToId: "doer",
		});
		expect(await prisma.taskReminder.count({ where: { taskId: first.id } })).toBe(0);
		expect((await manage.timingDetails({ householdId, id: first.id })).occurrence?.timing.reminder).toBeNull();
		expect(await complete.complete({ householdId, id: first.id })).toMatchObject({
			entry: { assignedTaskId: first.id },
		});

		// Without startNow, an already open first date moves on to the next turn.
		const later = await makeTask({ isRecurring: false });
		await manage.saveTiming(weeklySeries(later.id));
		expect(
			await prisma.taskScheduleVersion.findFirstOrThrow({ where: { schedule: { sourceId: later.id } } }),
		).toMatchObject({ firstPosition: 1 });
	});
});

test("starting now is limited to an open, unfinished, unscheduled one-off", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		const unavailable = { cause: { appErrorCode: "TASK_TIMING_UNAVAILABLE" } };
		const start = (id: string, timing: TaskTimingInput = weeklySeries(id).timing) =>
			manage.saveTiming({ ...weeklySeries(id), timing, startNow: true });

		const flexible = await makeTask({ cadenceIntervalMinutes: 10080 });
		await expect(start(flexible.id)).rejects.toMatchObject(unavailable);

		const pending = await makeTask({ isRecurring: false });
		await makeLog(pending, { status: "PENDING" });
		await expect(start(pending.id)).rejects.toMatchObject(unavailable);

		const oneOff = await makeTask({ isRecurring: false });
		// When the first turn opens later, start now is ignored and position 0 is kept.
		const future = await makeTask({ isRecurring: false });
		await start(future.id, { ...emptyTiming, show: "2026-11-25T18:00", by: "2026-11-26T07:00" });
		expect(
			await prisma.taskScheduleVersion.findFirstOrThrow({ where: { schedule: { sourceId: future.id } } }),
		).toMatchObject({ firstPosition: 0, opensLocal: "2026-11-25T18:00" });
		// The first turn's deadline has passed.
		await expect(
			start(oneOff.id, { ...emptyTiming, show: "2026-11-23T18:00", by: "2026-11-24T07:00" }),
		).rejects.toMatchObject(unavailable);
		// No deadline or planned time to keep it open for.
		await expect(start(oneOff.id, { ...emptyTiming, show: "2026-11-24T18:00" })).rejects.toMatchObject(unavailable);
		// A planned time still ahead is enough.
		await expect(
			start(oneOff.id, { ...emptyTiming, show: "2026-11-24T18:00", at: "2026-11-24T20:00" }),
		).resolves.toBeDefined();
		expect(
			await prisma.taskScheduleVersion.findFirstOrThrow({ where: { schedule: { sourceId: oneOff.id } } }),
		).toMatchObject({ firstPosition: 0 });

		// An existing series can't restart, even with unchanged timing.
		const { series } = await manage.timingDetails({ householdId, id: oneOff.id });
		if (!series) throw new Error("Expected series details");
		await expect(
			manage.saveTiming({
				...weeklySeries(oneOff.id),
				position: series.position,
				timing: series.local,
				startNow: true,
			}),
		).rejects.toMatchObject(unavailable);
	});
});

test("the series predecessor is the live turn before the next position, whichever row opens details", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await manage.saveTiming(weeklySeries(source.id));
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrence = (schedulePosition: number) =>
			prisma.assignedTask.findUniqueOrThrow({
				where: { occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: schedule.id, schedulePosition } },
			});
		expect((await manage.timingDetails({ householdId, id: source.id })).series?.predecessor).toBeNull();

		jest.setSystemTime(new Date("2026-11-24T06:00:00Z"));
		await makeLog(await occurrence(0), { status: "REJECTED" });
		const members = await membershipIds();
		const predecessor = {
			position: 0,
			dueAt: new Date("2026-11-24T18:00:00Z"),
			intendedAt: null,
			expiresAt: new Date("2026-12-01T05:00:00Z"),
			revisedExpiresAt: null,
			hasExplicitExpiry: false,
			hasLogs: true,
			occurrenceOverridden: false,
			assigneeMemberId: members.get("doer"),
			assigneeName: "Sam",
		};
		const fromSource = await manage.timingDetails({ householdId, id: source.id });
		expect(fromSource.series).toMatchObject({ position: 1, predecessor });
		const future = await occurrence(2);
		expect((await manage.timingDetails({ householdId, id: future.id })).series?.predecessor).toEqual(predecessor);
		const { series } = fromSource;
		if (!series) throw new Error("Expected series details");
		expect(
			await manage.previewTiming({ ...weeklySeries(source.id), position: series.position, timing: series.local }),
		).toMatchObject({ series: { position: 1, predecessor } });

		// A completed predecessor is no longer live.
		await makeLog(await occurrence(0), { status: "PENDING" });
		expect((await manage.timingDetails({ householdId, id: source.id })).series?.predecessor).toBeNull();
	});
});

test("a shorter repeat never closes the live turn before its deadline, including when it is regenerated", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await manage.saveTiming(weeklySeries(source.id));
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const predecessor = { occurrenceScheduleId: schedule.id, schedulePosition: 0 };
		jest.setSystemTime(new Date("2026-11-24T07:00:00Z"));
		const first = await prisma.assignedTask.findFirstOrThrow({ where: predecessor });
		expect(first.dueAt).toEqual(new Date("2026-11-24T18:00:00Z"));

		// Daily from Wednesday: the next turn opens at midnight, before the live turn's 07:00 deadline.
		const daily = {
			householdId,
			id: source.id,
			scope: "series" as const,
			interval: 1440 as const,
			position: 1,
			timing: { ...emptyTiming, by: "2026-11-25T23:59" },
		};
		await manage.saveTiming(daily);
		const next = await prisma.assignedTask.findFirstOrThrow({ where: { ...predecessor, schedulePosition: 1 } });
		expect(next.availableAt).toEqual(new Date("2026-11-24T11:00:00Z"));
		expect(await prisma.assignedTask.findFirstOrThrow({ where: predecessor })).toMatchObject({
			id: first.id,
			expiresAt: first.dueAt,
		});

		await prisma.assignedTask.delete({ where: { id: first.id } });
		await refreshHouseholdTaskOccurrences(householdId, new Date());
		expect((await prisma.assignedTask.findFirstOrThrow({ where: predecessor })).expiresAt).toEqual(first.dueAt);

		jest.setSystemTime(new Date("2026-11-24T12:00:00Z"));
		const regenerated = await prisma.assignedTask.findFirstOrThrow({ where: predecessor });
		expect(await complete.complete({ householdId, id: regenerated.id })).toMatchObject({
			entry: { assignedTaskId: regenerated.id },
		});
	});
});

const snapshotOf = async (logId: string) =>
	(await prisma.taskOccurrenceAssigneeSnapshot.findUnique({ where: { logId } }))?.assignedToId;

test("the start-now preview and save describe the open first turn", async () => {
	await withTaskClock("2026-11-24T06:00:00Z", async () => {
		const members = await membershipIds();
		const source = await makeTask({ isRecurring: false, assignedToId: null });
		const edit = {
			...weeklySeries(source.id),
			startNow: true,
			rotationMemberIds: [members.get("doer") ?? "", members.get("approver") ?? ""],
			reminder: { mode: "DEADLINE" as const, minutes: 60, openRecipientMemberId: null },
		};
		const expected = {
			assignedToId: "doer",
			timing: {
				position: 0,
				availableAt: new Date("2026-11-24T05:00:00Z"),
				dueAt: new Date("2026-11-24T18:00:00Z"),
				assignedToId: "doer",
				reminder: { at: new Date("2026-11-24T17:00:00Z"), recipient: { memberId: members.get("doer") } },
			},
			following: { position: 1, assignedToId: "approver" },
			series: { position: null, predecessor: null },
		};
		expect(await manage.previewTiming(edit)).toMatchObject(expected);
		expect(await manage.saveTiming(edit)).toMatchObject(expected);
		expect((await manage.timingDetails({ householdId, id: source.id })).series).toMatchObject({
			position: 1,
			rotationNextIndex: 1,
			predecessor: { position: 0, assigneeMemberId: members.get("doer") },
		});
	});
});

test("clearing a turn's explicit cutoff at a version boundary uses the lazy-generation cutoff", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await manage.saveTiming(weeklySeries(source.id));
		jest.setSystemTime(new Date("2026-11-24T07:00:00Z"));
		const turn = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule: { sourceId: source.id }, schedulePosition: 0 },
		});
		const occurrence = { householdId, id: turn.id, scope: "occurrence" as const };
		await manage.saveTiming({
			...occurrence,
			timing: { ...weeklySeries(source.id).timing, expires: "2026-11-25T12:00" },
		});
		await manage.saveTiming({
			householdId,
			id: source.id,
			scope: "series",
			interval: 1440,
			position: 1,
			timing: { ...emptyTiming, by: "2026-11-25T23:59" },
		});
		const cleared = { ...occurrence, timing: weeklySeries(source.id).timing };
		const timing = { expiresAt: new Date("2026-11-24T18:00:00Z"), hasExplicitExpiry: false };
		expect(await manage.previewTiming(cleared)).toMatchObject({ timing });
		expect(await manage.saveTiming(cleared)).toMatchObject({ timing });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: turn.id } })).toMatchObject(timing);
	});
});

test("a planned time must come before the next opening, while a deadline may reach it", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false });
		await expect(
			manage.previewTiming({
				...weeklySeries(source.id),
				timing: { ...emptyTiming, show: "2026-11-24T18:00", at: "2026-12-01T18:00" },
			}),
		).rejects.toMatchObject({ cause: { appErrorCode: "TASK_TIMING_OUTSIDE_INTERVAL" } });
		await expect(
			manage.previewTiming({
				...weeklySeries(source.id),
				timing: { ...emptyTiming, show: "2026-11-24T18:00", by: "2026-12-01T18:00" },
			}),
		).resolves.toMatchObject({ timing: { position: 0, expiresAt: new Date("2026-12-01T05:00:00Z") } });
	});
});

test("only approvers see other members' reminder reach", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence } = await setupRotation(["doer", "approver"]);
		for (const userId of ["doer", "approver"]) {
			await prisma.notificationPreference.create({
				data: { membershipId: memberIds.get(userId) ?? "", taskReminders: true },
			});
		}
		await manage.saveTiming({
			...series,
			position: 0,
			reminder: { mode: "DEADLINE", minutes: 60, openRecipientMemberId: null },
		});
		const first = await occurrence(0);
		const doerView = await complete.timingDetails({ householdId, id: first.id });
		expect(doerView.series?.rotationReach).toEqual([
			{ memberId: memberIds.get("doer"), taskRemindersEnabled: true, hasPushDevice: false },
			{ memberId: memberIds.get("approver"), taskRemindersEnabled: null, hasPushDevice: null },
		]);
		expect(doerView.occurrence?.timing.reminder?.recipient).toMatchObject({ taskRemindersEnabled: true });
		expect(doerView.series?.following?.reminder?.recipient).toMatchObject({
			memberId: memberIds.get("approver"),
			taskRemindersEnabled: null,
			hasPushDevice: null,
		});
		const approverView = await manage.timingDetails({ householdId, id: first.id });
		expect(approverView.series?.following?.reminder?.recipient).toMatchObject({
			taskRemindersEnabled: true,
			hasPushDevice: false,
		});
	});
});

test("echoing the current assignee is not a change, even where a change would be refused", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const members = await membershipIds();
		const oneOff = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await expect(
			complete.saveTiming({
				householdId,
				id: oneOff.id,
				scope: "occurrence",
				timing: emptyTiming,
				defaultAssigneeMemberId: members.get("doer"),
			}),
		).resolves.toMatchObject({ assignedToId: "doer" });

		const { series, occurrence, schedule } = await setupRotation();
		const versions = () => prisma.taskScheduleVersion.findMany({ where: { scheduleId: schedule.id } });
		const before = await versions();
		const { series: details } = await manage.timingDetails({ householdId, id: series.id });
		if (!details) throw new Error("Expected series details");
		await manage.saveTiming({
			...series,
			position: details.position,
			timing: details.local,
			defaultAssigneeMemberId: null,
		});
		expect(await versions()).toEqual(before);
		const first = await occurrence(0);
		const { occurrence: turn } = await manage.timingDetails({ householdId, id: first.id });
		if (!turn) throw new Error("Expected an occurrence");
		await expect(
			manage.saveTiming({
				householdId,
				id: first.id,
				scope: "occurrence",
				timing: turn.local,
				defaultAssigneeMemberId: null,
			}),
		).resolves.toBeDefined();
	});
});

test("a rotation list submitted next-first keeps the cycle, and an edited list starts with the next turn", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const { series, memberIds, occurrence, schedule } = await setupRotation();
		const ids = (...userIds: string[]) => userIds.map((userId) => memberIds.get(userId) ?? "");
		const versions = () =>
			prisma.taskScheduleVersion.findMany({ where: { scheduleId: schedule.id }, orderBy: { firstPosition: "asc" } });
		jest.setSystemTime(new Date("2026-12-01T06:00:00Z"));
		const { series: details } = await manage.timingDetails({ householdId, id: series.id });
		if (!details) throw new Error("Expected series details");
		expect(details).toMatchObject({ position: 2, rotationNextIndex: 2 });
		const edit = { ...series, position: details.position, timing: details.local };
		const before = await versions();

		// Outsider is next, so this is the stored cycle listed next-first.
		const shifted = { ...edit, rotationMemberIds: ids("outsider", "doer", "approver") };
		expect(await manage.previewTiming(shifted)).toMatchObject({
			timing: { position: 2, assignedToId: "outsider" },
			following: { position: 3, assignedToId: "doer" },
		});
		await manage.saveTiming(shifted);
		expect(await versions()).toEqual(before);
		expect((await manage.timingDetails({ householdId, id: series.id })).series).toMatchObject({
			rotationMemberIds: ids("doer", "approver", "outsider"),
			rotationNextIndex: 2,
		});

		// An edited list continues from the next turn with its first member.
		await manage.saveTiming({ ...edit, rotationMemberIds: ids("approver", "doer") });
		expect(await versions()).toMatchObject([
			before[0],
			{ firstPosition: 2, rotation: { memberIds: ids("approver", "doer"), anchorPosition: 2 } },
		]);
		expect(await occurrence(1)).toMatchObject({ assignedToId: "approver" });
		expect(await occurrence(2)).toMatchObject({ assignedToId: "approver" });
		expect(await occurrence(3)).toMatchObject({ assignedToId: "doer" });
		expect((await manage.timingDetails({ householdId, id: series.id })).series).toMatchObject({
			rotationNextIndex: 0,
		});
	});
});

test("reassigning a one-off or flexible task keeps earlier logs with the person who did them", async () => {
	await withTaskClock("2026-11-24T05:00:00Z", async () => {
		const members = await membershipIds();
		for (const overrides of [{ isRecurring: false }, { cadenceIntervalMinutes: 10080 }]) {
			const task = await makeTask(overrides);
			const log = await makeLog(task, { status: "REJECTED" });
			await manage.saveTiming({
				householdId,
				id: task.id,
				scope: overrides.isRecurring === false ? "occurrence" : "flexible",
				timing: emptyTiming,
				defaultAssigneeMemberId: members.get("approver"),
			});
			expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
				assignedToId: "approver",
			});
			expect(await snapshotOf(log.id)).toBe("doer");
		}
	});
});

test("converting a one-off with logs to a series with a new default snapshots the source's logs", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const members = await membershipIds();
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		const log = await makeLog(source, { status: "REJECTED" });
		await manage.saveTiming({ ...weeklySeries(source.id), defaultAssigneeMemberId: members.get("approver") });
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({
			assignedToId: "approver",
		});
		expect(await snapshotOf(log.id)).toBe("doer");
		expect(
			await prisma.assignedTask.findMany({
				where: { occurrenceSchedule: { sourceId: source.id } },
				select: { assignedToId: true },
			}),
		).toEqual([{ assignedToId: "approver" }, { assignedToId: "approver" }]);
	});
});

test("one save can change a fixed series' timing and its default together", async () => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const members = await membershipIds();
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await manage.saveTiming(weeklySeries(source.id));
		const schedule = await prisma.taskSchedule.findUniqueOrThrow({ where: { sourceId: source.id } });
		const occurrence = (schedulePosition: number) =>
			prisma.assignedTask.findUniqueOrThrow({
				where: { occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: schedule.id, schedulePosition } },
			});
		jest.setSystemTime(new Date("2026-11-24T06:00:00Z"));
		const edit = {
			...weeklySeries(source.id),
			position: 1,
			timing: { ...emptyTiming, show: "2026-12-01T19:00", by: "2026-12-02T08:00" },
			defaultAssigneeMemberId: members.get("approver"),
		};
		const expected = {
			timing: { position: 1, availableAt: new Date("2026-12-01T06:00:00Z"), assignedToId: "approver" },
		};
		expect(await manage.previewTiming(edit)).toMatchObject(expected);
		expect(await manage.saveTiming(edit)).toMatchObject(expected);
		expect(
			await prisma.taskScheduleVersion.findMany({
				where: { scheduleId: schedule.id },
				orderBy: { firstPosition: "asc" },
			}),
		).toMatchObject([{ firstPosition: 0 }, { firstPosition: 1, anchorPosition: 0, opensLocal: "2026-11-24T19:00" }]);
		expect(await occurrence(0)).toMatchObject({ assignedToId: "doer" });
		expect(await occurrence(1)).toMatchObject({
			assignedToId: "approver",
			availableAt: new Date("2026-12-01T06:00:00Z"),
		});
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({
			assignedToId: "approver",
		});
	});
});

test.each([
	{
		name: "a deadline",
		timing: { show: "2026-11-24T18:00", by: "2026-11-25T07:00" },
		revised: new Date("2026-11-24T18:00:00Z"),
	},
	{
		name: "a planned time only",
		timing: { show: "2026-11-24T18:00", at: "2026-11-25T07:00" },
		revised: new Date("2026-11-24T18:01:00Z"),
	},
	{ name: "an explicit cutoff", change: { hasExplicitExpiry: true }, revised: null },
	{ name: "a rejected log", log: true, revised: null },
	{ name: "an override", change: { occurrenceOverridden: true }, revised: null },
])("the cutoff guard on a live turn with $name", async ({ timing, change, log, revised }) => {
	await withTaskClock("2026-11-23T21:00:00Z", async () => {
		const source = await makeTask({ isRecurring: false, assignedToId: "doer" });
		await manage.saveTiming({
			...weeklySeries(source.id),
			timing: { ...emptyTiming, ...weeklySeries(source.id).timing, ...timing },
		});
		jest.setSystemTime(new Date("2026-11-24T07:00:00Z"));
		const turn = await prisma.assignedTask.findFirstOrThrow({
			where: { occurrenceSchedule: { sourceId: source.id }, schedulePosition: 0 },
		});
		if (change) await prisma.assignedTask.update({ where: { id: turn.id }, data: change });
		if (log) await makeLog(turn, { status: "REJECTED" });
		const daily = {
			householdId,
			id: source.id,
			scope: "series" as const,
			interval: 1440 as const,
			position: 1,
			timing: { ...emptyTiming, by: "2026-11-25T23:59" },
		};
		expect(await manage.previewTiming(daily)).toMatchObject({
			series: { position: 1, predecessor: { position: 0, expiresAt: turn.expiresAt, revisedExpiresAt: revised } },
		});
		const expiresAt = revised ?? turn.expiresAt;
		expect(await manage.saveTiming(daily)).toMatchObject({
			series: { position: 1, predecessor: { position: 0, expiresAt, revisedExpiresAt: revised } },
		});
		expect(await prisma.assignedTask.findUniqueOrThrow({ where: { id: turn.id } })).toMatchObject({ expiresAt });
	});
});
