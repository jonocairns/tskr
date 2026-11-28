import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { getTaskPerformedAt } from "@/lib/taskPerformedAt";
import { saveCompletionRepeat } from "@/server/completionRepeats";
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

const repeatUpgradeColumns = { completionRepeatDueAt: true, completionRepeatUpgradeContext: true } as const;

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
			omit: { performedAt: true, ...repeatUpgradeColumns },
		});
		await db.$disconnect();
		cpSync(join(migrations, target), join(staged, target), { recursive: true });
		deploy();
		const after = await db.pointLog.findMany({ orderBy: { id: "asc" }, omit: repeatUpgradeColumns });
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
		await db.user.createMany({ data: [{ id: "approver" }, { id: "departed" }] });
		await db.household.update({ where: { id: "home" }, data: { timeZone: "Pacific/Auckland" } });
		await db.householdMember.createMany({
			data: [
				{ householdId: "home", userId: "user", role: "DOER" },
				{ householdId: "home", userId: "approver", role: "APPROVER" },
				{ householdId: "home", userId: "departed", role: "DOER" },
			],
		});
		const performedAt = new Date("2026-11-24T06:00:00Z");
		const dueAt = new Date("2026-11-24T11:00:00Z");
		const departedPerformedAt = new Date("2026-11-27T06:00:00Z");
		const departedDueAt = new Date("2026-11-27T11:00:00Z");
		const lateSubmissionAt = new Date("2026-11-27T07:00:00Z");
		const savedDueAt = new Date("2026-11-25T11:00:00Z");
		for (const { id, waiting, ambiguous, successorDueAt = dueAt } of [
			{ id: "known", waiting: false, ambiguous: false },
			{ id: "ambiguous", waiting: false, ambiguous: true },
			{ id: "waiting", waiting: true, ambiguous: false },
			{ id: "ambiguous-waiting", waiting: true, ambiguous: true },
			{ id: "cascade", waiting: true, ambiguous: false, successorDueAt: departedDueAt },
			{ id: "cascade-live", waiting: false, ambiguous: false, successorDueAt: departedDueAt },
			{ id: "saved", waiting: true, ambiguous: false, successorDueAt: savedDueAt },
		]) {
			const repeat = {
				householdId: "home",
				presetId: "preset",
				cadenceTarget: 1,
				cadenceIntervalMinutes: 1440,
				repeatAfterCompletion: true,
				assignedAt: new Date("2026-11-23T00:00:00Z"),
			};
			await db.assignedTask.create({ data: { ...repeat, id, cadenceEndsAt: waiting ? null : successorDueAt } });
			await db.assignedTask.create({
				data: {
					...repeat,
					id: `${id}-next`,
					completionRepeatFromId: id,
					status: waiting ? "WAITING_FOR_COMPLETION" : "ACTIVE",
					availableAt: successorDueAt,
					dueAt: successorDueAt,
				},
			});
			if (id === "cascade-live") continue;
			const completion = { householdId: "home", userId: "user", points: 3, description: "Vacuum" };
			await db.pointLog.createMany({
				data: [
					{
						...completion,
						id: `${id}-current`,
						assignedTaskId: id,
						status: waiting ? "REJECTED" : "PENDING",
						createdAt: performedAt,
						performedAt: id === "cascade" ? null : performedAt,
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
		// The waiting successor retains the last rejected log's date after global account deletion.
		// A live successor can likewise retain a deleted pending log's date when new work is logged within its cutoff.
		await db.pointLog.createMany({
			data: ["cascade", "cascade-live"].map((id) => ({
				id: `${id}-departed`,
				assignedTaskId: id,
				householdId: "home",
				userId: "departed",
				points: 3,
				description: "Vacuum",
				status: id === "cascade" ? "REJECTED" : "PENDING",
				createdAt: departedPerformedAt,
			})),
		});
		await db.user.delete({ where: { id: "departed" } });
		expect(await db.pointLog.count({ where: { userId: "departed" } })).toBe(0);
		await db.pointLog.createMany({
			data: {
				id: "cascade-live-current",
				assignedTaskId: "cascade-live",
				householdId: "home",
				userId: "user",
				points: 3,
				description: "Vacuum",
				status: "PENDING",
				createdAt: lateSubmissionAt,
				performedAt,
			},
		});
		// A reverted completion on a repeat chain records no work, so it gets no snapshot.
		await db.pointLog.create({
			data: {
				id: "known-reverted",
				assignedTaskId: "known",
				householdId: "home",
				userId: "user",
				points: 3,
				description: "Vacuum",
				status: "APPROVED",
				createdAt: performedAt,
				revertedAt: lateSubmissionAt,
				revertedById: "approver",
			},
			select: { id: true },
		});
		await db.$disconnect();
		cpSync(join(migrations, savedDueTarget), join(staged, savedDueTarget), { recursive: true });
		deploy();
		expect(
			await db.pointLog.findUniqueOrThrow({
				where: { id: "known-current" },
				omit: { completionRepeatUpgradeContext: true },
			}),
		).toMatchObject({ completionRepeatDueAt: null });
		await db.pointLog.update({
			where: { id: "saved-current" },
			data: { completionRepeatDueAt: savedDueAt },
			select: { id: true },
		});
		await db.$disconnect();
		const snapshot = "20261125080000_snapshot_completion_repeat_upgrade_context";
		cpSync(join(migrations, snapshot), join(staged, snapshot), { recursive: true });
		deploy();
		expect(await db.assignedTask.findUniqueOrThrow({ where: { id: successor.id } })).toEqual(successor);
		expect(await db.pointLog.findMany({ where: { id: { in: ["claim", "work"] } }, orderBy: { id: "asc" } })).toEqual(
			after.map((log) => ({ ...log, completionRepeatDueAt: null, completionRepeatUpgradeContext: null })),
		);
		const legacyLogs = await db.pointLog.findMany({
			where: { id: { notIn: ["claim", "work"] } },
			select: { id: true, ...repeatUpgradeColumns },
			orderBy: { id: "asc" },
		});
		const capturedLogs = [
			"ambiguous-current",
			"ambiguous-previous",
			"ambiguous-waiting-current",
			"ambiguous-waiting-previous",
			"cascade-current",
			"cascade-live-current",
			"known-current",
			"waiting-current",
		];
		expect(legacyLogs).toHaveLength(capturedLogs.length + 3);
		expect(legacyLogs).toEqual(
			expect.arrayContaining([
				...capturedLogs.map((id) => ({
					id,
					completionRepeatDueAt: null,
					completionRepeatUpgradeContext: { timeZone: "Pacific/Auckland", interval: 1440 },
				})),
				{ id: "following", completionRepeatDueAt: null, completionRepeatUpgradeContext: null },
				{ id: "known-reverted", completionRepeatDueAt: null, completionRepeatUpgradeContext: null },
				{ id: "saved-current", completionRepeatDueAt: savedDueAt, completionRepeatUpgradeContext: null },
			]),
		);
		const next = (id: string) => db.assignedTask.findUniqueOrThrow({ where: { completionRepeatFromId: id } });
		expect(await next("known")).toMatchObject({ status: "ACTIVE", availableAt: dueAt, dueAt });
		expect(await next("cascade-live")).toMatchObject({
			status: "ACTIVE",
			availableAt: departedDueAt,
			dueAt: departedDueAt,
		});
		await db.household.update({ where: { id: "home" }, data: { timeZone: "America/Los_Angeles" } });
		await saveCompletionRepeat({ householdId: "home", id: "waiting", interval: 10080 });
		await logsFor("approver").updateStatus({ id: "known-current", action: "reject" });
		await logsFor("approver").updateStatus({ id: "cascade-live-current", action: "reject" });
		for (const { id, oldDueAt, expectedDueAt = dueAt } of [
			{ id: "known", oldDueAt: dueAt },
			{ id: "waiting", oldDueAt: dueAt },
			{ id: "cascade", oldDueAt: departedDueAt },
			{ id: "cascade-live", oldDueAt: departedDueAt },
			{ id: "saved", oldDueAt: savedDueAt, expectedDueAt: savedDueAt },
		]) {
			const logId = `${id}-current`;
			expect(await next(id)).toMatchObject({ id: `${id}-next`, status: "WAITING_FOR_COMPLETION", dueAt: oldDueAt });
			await logsFor("user").updateStatus({ id: logId, action: "resubmit" });
			expect(await next(id)).toMatchObject({
				id: `${id}-next`,
				status: "ACTIVE",
				availableAt: expectedDueAt,
				dueAt: expectedDueAt,
			});
			expect(await db.pointLog.findUniqueOrThrow({ where: { id: logId } })).toMatchObject({
				status: "PENDING",
				assignedTaskId: id,
				performedAt: id === "cascade" ? null : performedAt,
				completionRepeatDueAt: expectedDueAt,
			});
		}
		expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([]);
	} finally {
		await db.$disconnect();
		rmSync(directory, { recursive: true, force: true });
	}
}, 30_000);
