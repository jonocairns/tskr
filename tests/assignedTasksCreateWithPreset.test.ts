jest.mock("@/lib/prisma", () => ({
	get prisma() {
		return mockPrisma;
	},
}));
jest.mock("@/lib/auth", () => ({ getAuthSession: jest.fn() }));
jest.mock("superjson", () => ({
	__esModule: true,
	default: { serialize: (value: unknown) => value, deserialize: (value: unknown) => value },
}));

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getTaskSuggestions, getTasksManageData } from "@/lib/tasks/queries";
import { createOneOffFromSharedPreset } from "@/server/assignedTaskCreation";
import { assignedTasksRouter } from "@/server/routers/assignedTasks";
import { logsRouter } from "@/server/routers/logs";
import { presetsRouter } from "@/server/routers/presets";

// Runs through the real tRPC middleware so membership and approver checks are exercised.
const directory = mkdtempSync(join(tmpdir(), "tskr-create-with-preset-"));
const databaseUrl = `file:${join(directory, "test.db")}`;
const mockPrisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) });

const householdId = "home";
const callerContext = (userId: string) => ({
	req: undefined,
	session: { user: { id: userId }, expires: new Date(Date.now() + 60000).toISOString() },
	sessionTimestamps: { iat: Math.floor(Date.now() / 1000), lastActivity: Math.floor(Date.now() / 1000) },
});
const assignments = (userId: string) => assignedTasksRouter.createCaller(callerContext(userId));
const input = (overrides: Record<string, unknown> = {}) => ({
	householdId,
	preset: {
		label: "  Water plants  ",
		bucket: "ROUTINE" as const,
		iconKey: null,
		approvalOverride: "REQUIRE" as const,
	},
	assigneeId: "doer",
	cadenceTarget: 2,
	cadenceIntervalMinutes: 10080,
	isRecurring: true,
	...overrides,
});

beforeAll(() => {
	execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"], {
		env: { ...process.env, DATABASE_URL: databaseUrl },
		stdio: "pipe",
	});
}, 30000);

afterAll(async () => {
	await mockPrisma.$disconnect();
	rmSync(directory, { recursive: true, force: true });
});

beforeEach(async () => {
	await mockPrisma.pointLog.deleteMany();
	await mockPrisma.assignedTask.deleteMany();
	await mockPrisma.presetTaskOrder.deleteMany();
	await mockPrisma.presetTask.deleteMany();
	await mockPrisma.household.deleteMany();
	await mockPrisma.user.deleteMany();
	await mockPrisma.user.createMany({ data: [{ id: "approver" }, { id: "doer" }, { id: "outsider" }] });
	await mockPrisma.household.createMany({
		data: [
			{ id: householdId, name: "Home", createdById: "approver" },
			{ id: "other", name: "Other", createdById: "outsider" },
		],
	});
	await mockPrisma.householdMember.createMany({
		data: [
			{ householdId, userId: "approver", role: "APPROVER" },
			{ householdId, userId: "doer", role: "DOER" },
			{ householdId: "other", userId: "outsider", role: "DICTATOR" },
		],
	});
});

test("creates a shared preset and assigns it in one call", async () => {
	const { preset, assignedTask } = await assignments("approver").createWithPreset(input());

	expect(preset).toMatchObject({
		label: "Water plants",
		bucket: "ROUTINE",
		isShared: true,
		createdById: "approver",
		approvalOverride: "REQUIRE",
		sortOrder: 0,
	});
	expect(assignedTask).toMatchObject({
		householdId,
		presetId: preset.id,
		assignedToId: "doer",
		assignedById: "approver",
		cadenceTarget: 2,
		cadenceIntervalMinutes: 10080,
		isRecurring: true,
		status: "ACTIVE",
	});

	// The new preset is visible to other members' preset lists and usable for further assignments.
	const { presets } = await presetsRouter.createCaller(callerContext("doer")).list({ householdId });
	expect(presets.map((entry) => entry.id)).toContain(preset.id);
	await expect(
		assignments("approver").create({
			householdId,
			presetId: preset.id,
			assigneeId: null,
			cadenceTarget: 1,
			cadenceIntervalMinutes: 1440,
			isRecurring: false,
		}),
	).resolves.toMatchObject({ assignedTask: { presetId: preset.id, assignedToId: null } });
});

test("normalizes one-off targets and supports Open tasks", async () => {
	const { assignedTask } = await assignments("approver").createWithPreset(
		input({ assigneeId: null, isRecurring: false, cadenceTarget: 5 }),
	);
	expect(assignedTask).toMatchObject({ assignedToId: null, isRecurring: false, cadenceTarget: 1 });
});

test("rejects non-approvers and non-members without creating a preset", async () => {
	await expect(assignments("doer").createWithPreset(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
	await expect(assignments("outsider").createWithPreset(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
	expect(await mockPrisma.presetTask.count()).toBe(0);
	expect(await mockPrisma.assignedTask.count()).toBe(0);
});

test("a failed assignment leaves no orphan preset", async () => {
	await expect(assignments("approver").createWithPreset(input({ assigneeId: "outsider" }))).rejects.toMatchObject({
		code: "BAD_REQUEST",
		message: "Assignee not found in household",
	});
	await expect(assignments("approver").createWithPreset(input({ assigneeId: "missing-user" }))).rejects.toMatchObject({
		code: "BAD_REQUEST",
	});
	expect(await mockPrisma.presetTask.count()).toBe(0);
	expect(await mockPrisma.presetTaskOrder.count()).toBe(0);
	expect(await mockPrisma.assignedTask.count()).toBe(0);
});

test("rolls back the preset when writing the assignment fails", async () => {
	const runTransaction = mockPrisma.$transaction.bind(mockPrisma) as (
		fn: (tx: unknown) => Promise<unknown>,
	) => Promise<unknown>;
	const failingAssignment = {
		create: () => {
			throw new Error("disk full");
		},
	};
	const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
	jest.spyOn(mockPrisma, "$transaction").mockImplementationOnce(((fn: (tx: unknown) => Promise<unknown>) =>
		runTransaction((tx) =>
			fn(
				new Proxy(tx as object, {
					get: (target, key) => (key === "assignedTask" ? failingAssignment : Reflect.get(target, key)),
				}),
			),
		)) as never);

	await expect(assignments("approver").createWithPreset(input())).rejects.toMatchObject({
		code: "INTERNAL_SERVER_ERROR",
		message: "Failed to add task",
	});
	expect(consoleError).toHaveBeenCalled();
	consoleError.mockRestore();
	expect(await mockPrisma.presetTask.count()).toBe(0);
	expect(await mockPrisma.presetTaskOrder.count()).toBe(0);
});

test("validates the new preset's label and bucket", async () => {
	const caller = assignments("approver");
	await expect(caller.createWithPreset(input({ preset: { label: " x ", bucket: "QUICK" } }))).rejects.toMatchObject({
		code: "BAD_REQUEST",
	});
	await expect(
		caller.createWithPreset(input({ preset: { label: "Valid", bucket: "ENORMOUS" } })),
	).rejects.toMatchObject({ code: "BAD_REQUEST" });
	expect(await mockPrisma.presetTask.count()).toBe(0);
});

test("self-add applies member defaults and rejects assignment, approval and membership overrides", async () => {
	const input = { householdId, label: "  Fold towels  " };
	await mockPrisma.householdMember.update({
		where: { householdId_userId: { householdId, userId: "doer" } },
		data: { requiresApprovalDefault: true },
	});
	const doer = assignments("doer");
	for (const extra of [{ assigneeId: "approver" }, { assigneeId: null }, { approvalOverride: "SKIP" }]) {
		const payload = { ...input, ...extra };
		await expect(doer.createPersonal(payload)).rejects.toMatchObject({ code: "BAD_REQUEST" });
	}
	await expect(assignments("outsider").createPersonal(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
	expect(await mockPrisma.presetTask.count()).toBe(0);

	const { assignedTask } = await doer.createPersonal(input);
	expect(assignedTask).toMatchObject({
		assignedToId: "doer",
		assignedById: "doer",
		cadenceTarget: 1,
		isRecurring: false,
	});
	const presetId = assignedTask.presetId;
	expect(await mockPrisma.presetTask.findUniqueOrThrow({ where: { id: presetId } })).toMatchObject({
		label: "Fold towels",
		bucket: "QUICK",
		isShared: false,
		showInQuickLog: false,
		approvalOverride: null,
	});
	const presets = presetsRouter.createCaller(callerContext("doer"));
	const approverPresets = presetsRouter.createCaller(callerContext("approver"));
	const logs = logsRouter.createCaller(callerContext("doer"));
	await expect(presets.list({ householdId })).resolves.toEqual({ presets: [] });
	await expect(presets.saveToQuickLog({ householdId, id: presetId })).rejects.toMatchObject({ code: "FORBIDDEN" });
	await expect(approverPresets.saveToQuickLog({ householdId, id: presetId })).rejects.toMatchObject({
		code: "NOT_FOUND",
	});
	await expect(logs.create({ householdId, type: "preset", presetId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
	await expect(doer.createPersonal({ householdId, presetId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
	expect(await mockPrisma.presetTaskOrder.count()).toBe(0);

	await expect(doer.complete({ householdId, id: assignedTask.id })).resolves.toMatchObject({
		entry: { status: "PENDING", assignedTaskId: assignedTask.id, points: 3, userId: "doer", presetId },
	});
});

test("saving appends the existing personal item without changing board links or shared pickers", async () => {
	const approver = assignments("approver");
	const presets = presetsRouter.createCaller(callerContext("approver"));
	const { preset: shared } = await presets.create({
		householdId,
		label: "First task",
		bucket: "QUICK",
		isShared: true,
	});
	const { assignedTask: task } = await approver.createPersonal({ householdId, label: "Second task" });
	const { entry } = await approver.complete({ householdId, id: task.id });
	const { preset: last } = await presets.create({
		householdId,
		label: "Third task",
		bucket: "ROUTINE",
		isShared: false,
	});
	const id = task.presetId;
	await expect(presets.reorder({ householdId, orderedPresetIds: [last.id, shared.id] })).resolves.toEqual({ ok: true });

	await presets.saveToQuickLog({ householdId, id });
	await presets.saveToQuickLog({ householdId, id });
	const { presets: visible } = await presets.list({ householdId });
	expect(visible.map((preset) => preset.id)).toEqual([last.id, shared.id, id]);
	expect(visible.at(-1)).toMatchObject({ isShared: false, createdById: "approver" });
	expect(await mockPrisma.presetTaskOrder.count()).toBe(3);
	await expect(presetsRouter.createCaller(callerContext("doer")).list({ householdId })).resolves.toMatchObject({
		presets: [{ id: shared.id }],
	});
	await expect(getTaskSuggestions(householdId)).resolves.toEqual([{ id: shared.id, label: shared.label }]);
	await expect(getTasksManageData({ householdId, userId: "approver", timeZone: "UTC" })).resolves.toMatchObject({
		presets: [{ id: shared.id }],
	});
	expect(await mockPrisma.pointLog.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
		presetId: id,
		assignedTaskId: task.id,
	});
});

test("shared one-off helper participates in the caller transaction and validates the household item and assignee", async () => {
	const { preset } = await presetsRouter.createCaller(callerContext("approver")).create({
		householdId,
		label: "Wash sheets",
		bucket: "QUICK",
		isShared: true,
	});
	const input = { householdId, presetId: preset.id, assignedById: null, assigneeId: null };
	await expect(
		prisma.$transaction((tx) => createOneOffFromSharedPreset(tx, { ...input, assigneeId: "outsider" })),
	).rejects.toMatchObject({ code: "BAD_REQUEST" });
	await expect(
		prisma.$transaction((tx) => createOneOffFromSharedPreset(tx, { ...input, householdId: "other" })),
	).rejects.toMatchObject({ code: "BAD_REQUEST" });
	await expect(
		prisma.$transaction(async (tx) => {
			await createOneOffFromSharedPreset(tx, input);
			throw new Error("Could not record event");
		}),
	).rejects.toThrow("Could not record event");
	expect(await mockPrisma.assignedTask.count()).toBe(0);
	const task = await prisma.$transaction((tx) => createOneOffFromSharedPreset(tx, input));
	expect(task).toMatchObject({ assignedToId: null, assignedById: null, presetId: preset.id, isRecurring: false });
	await mockPrisma.presetTask.update({ where: { id: preset.id }, data: { archivedAt: new Date() } });
	await expect(prisma.$transaction((tx) => createOneOffFromSharedPreset(tx, input))).rejects.toMatchObject({
		code: "BAD_REQUEST",
	});
});
