import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";

test("the device retry upgrade carries legacy due times forward and preserves delivery history", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tskr-push-retry-upgrade-"));
	const databaseUrl = `file:${join(directory, "test.db")}`;
	const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) });
	const migrations = "prisma/migrations";
	const target = "20261125021000_scheduled_push_device_retry";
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

		await db.user.create({ data: { id: "recipient" } });
		await db.household.create({ data: { id: "home", name: "Home", createdById: "recipient" } });
		await db.householdMember.create({ data: { id: "member", householdId: "home", userId: "recipient", role: "DOER" } });
		await db.$executeRaw`INSERT INTO "ScheduledPushDelivery" ("id", "membershipId", "kind", "scheduledAt", "status", "attemptedAt", "retryAt")
			VALUES ('delivery', 'member', 'taskReminder', '2026-11-24T07:00:00.000Z', 'RETRY', '2026-11-24T07:01:00.000Z', '2026-11-24T07:02:00.000Z')`;
		await db.$executeRaw`INSERT INTO "ScheduledPushDevice" ("deliveryId", "subscriptionId", "status")
			VALUES ('delivery', 'accepted', 'SENT'), ('delivery', 'ambiguous', 'AMBIGUOUS'), ('delivery', 'rejected', 'RETRY')`;
		await db.$executeRaw`INSERT INTO "ScheduledPushItem" ("deliveryId", "membershipId", "kind", "logicalKey", "taskId")
			VALUES ('delivery', 'member', 'taskReminder', 'task:bins', 'bins')`;
		await db.$disconnect();

		cpSync(join(migrations, target), join(staged, target), { recursive: true });
		deploy();

		const delivery = await db.scheduledPushDelivery.findUniqueOrThrow({
			where: { id: "delivery" },
			select: {
				status: true,
				retryAt: true,
				items: { select: { logicalKey: true, taskId: true } },
				devices: { orderBy: { subscriptionId: "asc" }, select: { subscriptionId: true, status: true, retryAt: true } },
			},
		});
		const retryAt = new Date("2026-11-24T07:02:00.000Z");
		expect(delivery).toEqual({
			status: "RETRY",
			retryAt,
			items: [{ logicalKey: "task:bins", taskId: "bins" }],
			devices: [
				{ subscriptionId: "accepted", status: "SENT", retryAt: null },
				{ subscriptionId: "ambiguous", status: "AMBIGUOUS", retryAt: null },
				{ subscriptionId: "rejected", status: "RETRY", retryAt },
			],
		});
		expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([]);
	} finally {
		await db.$disconnect();
		rmSync(directory, { recursive: true, force: true });
	}
}, 30_000);
