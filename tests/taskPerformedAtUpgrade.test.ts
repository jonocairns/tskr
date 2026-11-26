import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { getTaskPerformedAt } from "@/lib/taskPerformedAt";

test("the performed time and completion repeat migrations preserve old task links, claims and audit dates", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tskr-performed-at-upgrade-"));
	const databaseUrl = `file:${join(directory, "upgrade.db")}`;
	const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) });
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
		await db.$disconnect();
		cpSync(join(migrations, savedDueTarget), join(staged, savedDueTarget), { recursive: true });
		deploy();
		expect(await db.assignedTask.findUniqueOrThrow({ where: { id: successor.id } })).toEqual(successor);
		expect(await db.pointLog.findMany({ orderBy: { id: "asc" } })).toEqual(
			after.map((log) => ({ ...log, completionRepeatDueAt: null })),
		);
		expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([]);
	} finally {
		await db.$disconnect();
		rmSync(directory, { recursive: true, force: true });
	}
}, 30_000);
