import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { getTaskPerformedAt } from "@/lib/taskPerformedAt";
import { logsRouter } from "@/server/routers/logs";

let mockPrisma: PrismaClient;
jest.mock("@/lib/prisma", () => ({
	get prisma() {
		return mockPrisma;
	},
}));
jest.mock("@/server/trpc", () => {
	const { initTRPC } = jest.requireActual<typeof import("@trpc/server")>("@trpc/server");
	const t = initTRPC.create();
	return { router: t.router, protectedProcedure: t.procedure, householdProcedure: t.procedure.input };
});
jest.mock("@/lib/i18nServer", () => ({ getServerT: jest.fn() }));

const logsFor = (id: string) =>
	logsRouter.createCaller({
		session: { user: { id }, expires: "2099-01-01T00:00:00Z" },
		sessionTimestamps: { iat: undefined, lastActivity: undefined },
		req: undefined,
	});

test("the performed time and completion repeat migrations preserve old task links, claims and audit dates", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tskr-performed-at-upgrade-"));
	const databaseUrl = `file:${join(directory, "upgrade.db")}`;
	const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) });
	mockPrisma = db;
	const migrations = "prisma/migrations";
	const target = "20261125040000_task_performed_at";
	const repeatTarget = "20261125051000_repeat_after_completion";
	const savedDueTarget = "20261125051100_save_repeat_due_time";
	const staged = join(directory, "migrations");
	const config = join(directory, "prisma.config.ts");
	const deploy = () =>
		execFileSync(
			process.execPath,
			[require.resolve("prisma/build/index.js"), "migrate", "deploy", "--config", config],
			{
				stdio: "pipe",
			},
		);
	try {
		mkdirSync(staged);
		for (const name of readdirSync(migrations)) {
			if (name < target || name === "migration_lock.toml") {
				cpSync(join(migrations, name), join(staged, name), { recursive: true });
			}
		}
		writeFileSync(
			config,
			`export default ${JSON.stringify({
				schema: resolve("prisma/schema.prisma"),
				migrations: { path: staged },
				datasource: { url: databaseUrl },
			})};`,
		);
		deploy();
		await db.user.create({ data: { id: "user" } });
		await db.household.create({ data: { id: "home", name: "Home", createdById: "user" } });
		await db.presetTask.create({
			data: { id: "preset", householdId: "home", createdById: "user", label: "Vacuum", bucket: "QUICK" },
		});
		await db.$executeRaw`
			INSERT INTO "AssignedTask" ("id", "householdId", "presetId", "cadenceTarget", "cadenceIntervalMinutes")
			VALUES ('occurrence', 'home', 'preset', 1, 1440)
		`;
		const createdAt = new Date("2026-11-23T11:00:00Z");
		const approvedAt = new Date("2026-11-23T13:00:00Z");
		await db.pointLog.createMany({
			data: [
				{
					id: "work",
					householdId: "home",
					userId: "user",
					description: "Vacuum",
					points: 3,
					assignedTaskId: "occurrence",
					createdAt,
					approvedAt,
				},
				{
					id: "claim",
					householdId: "home",
					userId: "user",
					kind: "REWARD",
					description: "Claim",
					points: -50,
					rewardCost: 50,
					createdAt,
				},
			],
		});
		const before = await db.pointLog.findMany({
			orderBy: { id: "asc" },
			omit: { performedAt: true, completionRepeatDueAt: true },
		});
		await db.$disconnect();
		cpSync(join(migrations, target), join(staged, target), { recursive: true });
		deploy();
		const after = await db.pointLog.findMany({ orderBy: { id: "asc" }, omit: { completionRepeatDueAt: true } });
		expect(after).toEqual(before.map((log) => ({ ...log, performedAt: null })));
		expect(after.map(getTaskPerformedAt)).toEqual([createdAt, createdAt]);
		await db.$disconnect();
		for (const name of readdirSync(migrations)) {
			if (name > target && name < repeatTarget) {
				cpSync(join(migrations, name), join(staged, name), { recursive: true });
			}
		}
		deploy();
		const legacyTask = await db.assignedTask.findUniqueOrThrow({
			where: { id: "occurrence" },
			omit: { repeatAfterCompletion: true, completionRepeatFromId: true },
		});
		await db.$disconnect();
		cpSync(join(migrations, repeatTarget), join(staged, repeatTarget), { recursive: true });
		deploy();
		expect(await db.assignedTask.findUniqueOrThrow({ where: { id: "occurrence" } })).toEqual({
			...legacyTask,
			repeatAfterCompletion: false,
			completionRepeatFromId: null,
		});
		const successor = await db.assignedTask.create({
			data: {
				householdId: "home",
				presetId: "preset",
				cadenceTarget: 1,
				cadenceIntervalMinutes: 1440,
				repeatAfterCompletion: true,
				completionRepeatFromId: "occurrence",
			},
		});
		await db.user.create({ data: { id: "approver" } });
		await db.household.update({ where: { id: "home" }, data: { timeZone: "Pacific/Auckland" } });
		await db.householdMember.createMany({
			data: [
				{ householdId: "home", userId: "user", role: "DOER" },
				{ householdId: "home", userId: "approver", role: "APPROVER" },
			],
		});
		const performedAt = new Date("2026-11-24T06:00:00Z");
		const dueAt = new Date("2026-11-24T11:00:00Z");
		for (const { id, waiting, ambiguous } of [
			{ id: "known", waiting: false, ambiguous: false },
			{ id: "ambiguous", waiting: false, ambiguous: true },
			{ id: "waiting", waiting: true, ambiguous: false },
			{ id: "ambiguous-waiting", waiting: true, ambiguous: true },
		]) {
			const repeat = {
				householdId: "home",
				presetId: "preset",
				cadenceTarget: 1,
				cadenceIntervalMinutes: 1440,
				repeatAfterCompletion: true,
				assignedAt: new Date("2026-11-23T00:00:00Z"),
			};
			await db.assignedTask.create({ data: { ...repeat, id, cadenceEndsAt: waiting ? null : dueAt } });
			await db.assignedTask.create({
				data: {
					...repeat,
					id: `${id}-next`,
					completionRepeatFromId: id,
					status: waiting ? "WAITING_FOR_COMPLETION" : "ACTIVE",
					availableAt: dueAt,
					dueAt,
				},
			});
			const completion = { householdId: "home", userId: "user", points: 3, description: "Vacuum" };
			await db.pointLog.createMany({
				data: [
					{
						...completion,
						id: `${id}-current`,
						assignedTaskId: id,
						status: waiting ? "REJECTED" : "PENDING",
						performedAt,
					},
					...(ambiguous
						? [{ ...completion, id: `${id}-previous`, assignedTaskId: id, status: "REJECTED" as const }]
						: []),
					...(ambiguous && !waiting
						? [{ ...completion, id: "following", assignedTaskId: `${id}-next`, status: "PENDING" as const }]
						: []),
				],
			});
		}
		await db.$disconnect();
		cpSync(join(migrations, savedDueTarget), join(staged, savedDueTarget), { recursive: true });
		deploy();
		expect(await db.pointLog.findUniqueOrThrow({ where: { id: "known-current" } })).toMatchObject({
			completionRepeatDueAt: null,
		});
		await db.$disconnect();
		const backfill = "20261125080000_backfill_completion_repeat_due_time";
		cpSync(join(migrations, backfill), join(staged, backfill), { recursive: true });
		deploy();
		expect(await db.assignedTask.findUniqueOrThrow({ where: { id: successor.id } })).toEqual(successor);
		expect(await db.pointLog.findMany({ where: { id: { in: ["claim", "work"] } }, orderBy: { id: "asc" } })).toEqual(
			after.map((log) => ({ ...log, completionRepeatDueAt: null })),
		);
		const legacyLogs = await db.pointLog.findMany({
			where: { id: { notIn: ["claim", "work"] } },
			select: { id: true, assignedTaskId: true, completionRepeatDueAt: true },
			orderBy: { id: "asc" },
		});
		expect(legacyLogs).toEqual([
			{ id: "ambiguous-current", assignedTaskId: "ambiguous", completionRepeatDueAt: null },
			{ id: "ambiguous-previous", assignedTaskId: "ambiguous", completionRepeatDueAt: null },
			{ id: "ambiguous-waiting-current", assignedTaskId: "ambiguous-waiting", completionRepeatDueAt: null },
			{ id: "ambiguous-waiting-previous", assignedTaskId: "ambiguous-waiting", completionRepeatDueAt: null },
			{ id: "following", assignedTaskId: "ambiguous-next", completionRepeatDueAt: null },
			{ id: "known-current", assignedTaskId: "known", completionRepeatDueAt: dueAt },
			{ id: "waiting-current", assignedTaskId: "waiting", completionRepeatDueAt: dueAt },
		]);
		await logsFor("approver").updateStatus({ id: "known-current", action: "reject" });
		await db.household.update({ where: { id: "home" }, data: { timeZone: "America/Los_Angeles" } });
		for (const id of ["known", "waiting"]) {
			const next = () => db.assignedTask.findUniqueOrThrow({ where: { completionRepeatFromId: id } });
			const logId = `${id}-current`;
			expect(await next()).toMatchObject({ id: `${id}-next`, status: "WAITING_FOR_COMPLETION", dueAt });
			await logsFor("user").updateStatus({ id: logId, action: "resubmit" });
			expect(await next()).toMatchObject({ id: `${id}-next`, status: "ACTIVE", availableAt: dueAt, dueAt });
			expect(await db.pointLog.findUniqueOrThrow({ where: { id: logId } })).toMatchObject({
				status: "PENDING",
				assignedTaskId: id,
				performedAt,
				completionRepeatDueAt: dueAt,
			});
		}
		expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([]);
	} finally {
		await db.$disconnect();
		rmSync(directory, { recursive: true, force: true });
	}
}, 30_000);
