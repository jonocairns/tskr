import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { getVisiblePresetWhere } from "@/lib/presetVisibility";

test("Quick log visibility upgrades existing items without changing order rows or historical links", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tskr-quick-log-visibility-"));
	const databaseUrl = `file:${join(directory, "test.db")}`;
	const db = new PrismaClient({
		adapter: new PrismaBetterSqlite3({ url: databaseUrl }),
		omit: { pointLog: { performedAt: true, completionRepeatDueAt: true, completionRepeatUpgradeContext: true } },
	});
	const migrations = "prisma/migrations";
	const migration = "20261125000000_add_quick_log_visibility";
	const schemaOutsidePresetTable = () => db.$queryRaw`
		SELECT type, name, tbl_name, sql FROM sqlite_master
		WHERE name != 'PresetTask' AND name NOT LIKE 'sqlite_%' ORDER BY type, name`;
	try {
		const stagedMigrations = join(directory, "migrations");
		mkdirSync(stagedMigrations);
		for (const name of readdirSync(migrations)) {
			if (name < migration || name === "migration_lock.toml") {
				cpSync(join(migrations, name), join(stagedMigrations, name), { recursive: true });
			}
		}
		const config = join(directory, "prisma.config.ts");
		writeFileSync(
			config,
			`export default ${JSON.stringify({ schema: resolve("prisma/schema.prisma"), migrations: { path: stagedMigrations }, datasource: { url: databaseUrl } })};`,
		);
		const deploy = () =>
			execFileSync(
				process.execPath,
				[require.resolve("prisma/build/index.js"), "migrate", "deploy", "--config", config],
				{
					stdio: "pipe",
				},
			);
		deploy();
		await db.user.createMany({ data: [{ id: "creator" }, { id: "viewer" }] });
		await db.household.create({ data: { id: "home", name: "Home", createdById: "creator" } });
		const archivedAt = new Date("2026-11-01T00:00:00Z");
		for (const [id, isShared, archiveDate] of [
			["shared", true, null],
			["personal", false, null],
			["archived", true, archivedAt.toISOString()],
		] as const) {
			await db.$executeRaw`INSERT INTO "PresetTask" ("id", "householdId", "createdById", "label", "bucket", "isShared", "archivedAt", "updatedAt")
				VALUES (${id}, 'home', 'creator', ${id}, 'QUICK', ${isShared}, ${archiveDate}, CURRENT_TIMESTAMP)`;
		}
		await db.$executeRaw`INSERT INTO "AssignedTask" ("id", "householdId", "presetId", "archivedAt", "cadenceTarget", "cadenceIntervalMinutes", "status")
			VALUES ('task', 'home', 'archived', ${archivedAt.toISOString()}, 1, 1440, 'COMPLETED')`;
		const tasks = await db.$queryRaw`SELECT * FROM "AssignedTask"`;
		const log = await db.pointLog.create({
			data: {
				householdId: "home",
				userId: "creator",
				presetId: "archived",
				assignedTaskId: "task",
				description: "Archived",
				points: 3,
			},
		});
		const order = await db.presetTaskOrder.create({
			data: { householdId: "home", userId: "creator", presetId: "shared", sortOrder: 2 },
		});
		const before = await db.presetTask.findMany({ omit: { showInQuickLog: true }, orderBy: { id: "asc" } });
		const beforeSchema = await schemaOutsidePresetTable();
		await db.$disconnect();

		cpSync(join(migrations, migration), join(stagedMigrations, migration), { recursive: true });
		deploy();
		expect(await db.presetTask.findMany({ orderBy: { id: "asc" } })).toEqual(
			before.map((preset) => ({ ...preset, showInQuickLog: true })),
		);
		const visible = async (userId: string) =>
			(await db.presetTask.findMany({ where: getVisiblePresetWhere("home", userId), orderBy: { id: "asc" } })).map(
				(preset) => preset.id,
			);
		expect(await visible("creator")).toEqual(["personal", "shared"]);
		expect(await visible("viewer")).toEqual(["shared"]);
		expect(await db.$queryRaw`SELECT * FROM "AssignedTask"`).toEqual(tasks);
		expect(await db.pointLog.findMany()).toEqual([log]);
		expect(await db.presetTaskOrder.findMany()).toEqual([order]);
		expect(await schemaOutsidePresetTable()).toEqual(beforeSchema);
		expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([]);
	} finally {
		await db.$disconnect();
		rmSync(directory, { recursive: true, force: true });
	}
}, 30_000);
