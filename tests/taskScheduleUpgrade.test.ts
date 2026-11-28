import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { getAssignedTaskEligibility } from "@/lib/assignedTasks";

test("schedule upgrade keeps the flexible task's full history and leaves unrelated tables intact", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tskr-schedule-upgrade-"));
	const databaseUrl = `file:${join(directory, "test.db")}`;
	const db = new PrismaClient({
		adapter: new PrismaBetterSqlite3({ url: databaseUrl }),
		omit: {
			pointLog: { performedAt: true, completionRepeatDueAt: true, completionRepeatUpgradeContext: true },
			assignedTask: { repeatAfterCompletion: true, completionRepeatFromId: true },
		},
	});
	const migrations = "prisma/migrations";
	const target = "20261125010000_task_schedules";
	const unrelatedSchema = () => db.$queryRaw`
		SELECT type, name, tbl_name, sql FROM sqlite_master
		WHERE tbl_name NOT IN ('AssignedTask', 'TaskSchedule', 'TaskScheduleVersion')
		AND name NOT LIKE 'sqlite_%' ORDER BY type, name`;
	try {
		const staged = join(directory, "migrations");
		mkdirSync(staged);
		for (const name of readdirSync(migrations)) {
			if (name < target || name === "migration_lock.toml") {
				cpSync(join(migrations, name), join(staged, name), { recursive: true });
			}
		}
		const config = join(directory, "prisma.config.ts");
		writeFileSync(
			config,
			`export default ${JSON.stringify({
				schema: resolve("prisma/schema.prisma"),
				migrations: { path: staged },
				datasource: { url: databaseUrl },
			})};`,
		);
		const deploy = () =>
			execFileSync(
				process.execPath,
				[require.resolve("prisma/build/index.js"), "migrate", "deploy", "--config", config],
				{ stdio: "pipe" },
			);
		deploy();
		await db.user.create({ data: { id: "creator" } });
		await db.household.create({ data: { id: "home", name: "Home", createdById: "creator" } });
		await db.presetTask.create({
			data: { id: "preset", householdId: "home", createdById: "creator", label: "Vacuum", bucket: "QUICK" },
			select: { id: true },
		});
		await db.$executeRaw`INSERT INTO "AssignedTask" ("id", "householdId", "presetId", "assignedById", "assignedAt", "cadenceTarget", "cadenceIntervalMinutes", "isRecurring")
			VALUES ('legacy', 'home', 'preset', 'creator', '2026-11-01T00:00:00Z', 3, 10080, true)`;
		const logs = await Promise.all(
			["2026-11-22T12:00:00Z", "2026-11-24T00:00:00Z"].map((createdAt) =>
				db.pointLog.create({
					data: {
						householdId: "home",
						userId: "creator",
						assignedTaskId: "legacy",
						description: "Vacuum",
						points: 3,
						createdAt: new Date(createdAt),
					},
				}),
			),
		);
		const before = await unrelatedSchema();
		await db.$disconnect();
		cpSync(join(migrations, target), join(staged, target), { recursive: true });
		deploy();
		const task = await db.assignedTask.findUniqueOrThrow({
			where: { id: "legacy" },
			select: {
				isRecurring: true,
				cadenceIntervalMinutes: true,
				cadenceTarget: true,
				availableAt: true,
				dueAt: true,
				expiresAt: true,
				occurrenceScheduleId: true,
				cadenceEndsAt: true,
				logs: true,
			},
		});
		expect(task).toMatchObject({
			availableAt: null,
			dueAt: null,
			expiresAt: null,
			occurrenceScheduleId: null,
			cadenceEndsAt: null,
		});
		expect(task.logs).toEqual(expect.arrayContaining(logs));
		expect(
			getAssignedTaskEligibility({
				task,
				logs: task.logs,
				timeZone: "Pacific/Auckland",
				now: new Date("2026-11-25T00:00:00Z"),
			}),
		).toMatchObject({ progress: 2, isActive: true });
		expect(await unrelatedSchema()).toEqual(before);
		expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([]);

		// A calendar occurrence already assigned and logged before rotation keeps both links.
		await db.$executeRaw`INSERT INTO "TaskSchedule" ("id", "sourceId") VALUES ('series', 'legacy')`;
		await db.$executeRaw`INSERT INTO "TaskScheduleVersion" ("scheduleId", "firstPosition", "anchorPosition", "interval", "timeZone", "opensLocal")
			VALUES ('series', 0, 0, 10080, 'Pacific/Auckland', '2026-11-25T18:00')`;
		await db.$executeRaw`INSERT INTO "AssignedTask" ("id", "householdId", "presetId", "assignedToId", "cadenceTarget", "cadenceIntervalMinutes", "occurrenceScheduleId", "schedulePosition")
			VALUES ('turn', 'home', 'preset', 'creator', 1, 10080, 'series', 0)`;
		const occurrenceLog = await db.pointLog.create({
			data: { householdId: "home", userId: "creator", assignedTaskId: "turn", description: "Vacuum", points: 3 },
		});
		const rotation = "20261125050000_task_rotation";
		await db.$disconnect();
		cpSync(join(migrations, rotation), join(staged, rotation), { recursive: true });
		deploy();
		expect(
			await db.taskSchedule.findUniqueOrThrow({
				where: { id: "series" },
				include: { versions: true, occurrences: { include: { logs: true } } },
			}),
		).toMatchObject({
			versions: [{ firstPosition: 0, rotation: null }],
			occurrences: [{ id: "turn", assignedToId: "creator", occurrenceAssigneeOverride: null, logs: [occurrenceLog] }],
		});
		expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([]);
	} finally {
		await db.$disconnect();
		rmSync(directory, { recursive: true, force: true });
	}
}, 30_000);
