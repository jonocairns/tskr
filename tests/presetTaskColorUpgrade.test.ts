import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";

test("Quick log colour migration adds an empty colour and leaves everything else alone", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tskr-color-upgrade-"));
	const databaseUrl = `file:${join(directory, "test.db")}`;
	const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) });
	const migration = readdirSync("prisma/migrations").find((name) => name.endsWith("_preset_task_color"));
	if (!migration) throw new Error("Colour migration missing");
	const deploy = (config?: string) =>
		execFileSync(
			process.execPath,
			[require.resolve("prisma/build/index.js"), "migrate", "deploy", ...(config ? ["--config", config] : [])],
			{ env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe" },
		);
	const unrelatedSchema = () => db.$queryRaw`
		SELECT type, name, tbl_name, sql FROM sqlite_master
		WHERE tbl_name != 'PresetTask' AND name NOT LIKE 'sqlite_%' ORDER BY type, name`;
	try {
		const oldMigrations = join(directory, "migrations");
		mkdirSync(oldMigrations);
		for (const name of readdirSync("prisma/migrations")) {
			if (name < migration || name === "migration_lock.toml")
				cpSync(join("prisma/migrations", name), join(oldMigrations, name), { recursive: true });
		}
		const config = join(directory, "prisma.config.ts");
		writeFileSync(
			config,
			`export default ${JSON.stringify({ schema: resolve("prisma/schema.prisma"), migrations: { path: oldMigrations }, datasource: { url: databaseUrl } })};`,
		);
		deploy(config);
		await db.user.create({ data: { id: "creator" } });
		await db.household.create({ data: { id: "home", name: "Home", createdById: "creator" } });
		// Raw SQL: the generated client already expects the colour column.
		await db.$executeRaw`INSERT INTO "PresetTask" ("id", "householdId", "createdById", "label", "bucket", "iconKey", "isShared", "updatedAt") VALUES ('preset', 'home', 'creator', 'Bins', 'QUICK', 'Trash2', true, CURRENT_TIMESTAMP)`;
		await db.$executeRaw`INSERT INTO "PresetTaskOrder" ("householdId", "userId", "presetId", "sortOrder", "updatedAt") VALUES ('home', 'creator', 'preset', 3, CURRENT_TIMESTAMP)`;
		const beforeTask = await db.$queryRaw<Array<Record<string, unknown>>>`SELECT * FROM "PresetTask"`;
		const beforeOrders = await db.$queryRaw`SELECT * FROM "PresetTaskOrder"`;
		const beforeSchema = await unrelatedSchema();
		await db.$disconnect();
		deploy();

		expect(await db.$queryRaw`SELECT * FROM "PresetTask"`).toEqual(
			beforeTask.map((task) => ({ ...task, color: null })),
		);
		expect(await db.$queryRaw`SELECT * FROM "PresetTaskOrder"`).toEqual(beforeOrders);
		expect(await unrelatedSchema()).toEqual(beforeSchema);
		const sql = readFileSync(join("prisma/migrations", migration, "migration.sql"), "utf8");
		expect(sql).not.toMatch(/DROP|CREATE|PRAGMA|PresetTaskOrder|AssignedTask/);
	} finally {
		await db.$disconnect();
		rmSync(directory, { recursive: true, force: true });
	}
}, 30_000);
