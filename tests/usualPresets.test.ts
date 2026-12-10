jest.mock("@/lib/prisma", () => ({
	get prisma() {
		return mockPrisma;
	},
}));

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { getUsualPresetIds, rankUsualPresetIds } from "@/lib/dashboard/usualPresets";

const directory = mkdtempSync(join(tmpdir(), "tskr-usual-presets-"));
const databaseUrl = `file:${join(directory, "test.db")}`;
const mockPrisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) });

const now = new Date("2026-12-10T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

beforeAll(async () => {
	execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"], {
		env: { ...process.env, DATABASE_URL: databaseUrl },
		stdio: "pipe",
	});
	await mockPrisma.user.createMany({ data: [{ id: "member" }, { id: "other" }] });
	await mockPrisma.household.createMany({
		data: [
			{ id: "home", name: "Home", createdById: "member" },
			{ id: "away", name: "Away", createdById: "member" },
		],
	});
	const preset = (id: string, extra: object = {}) => ({
		id,
		householdId: "home",
		createdById: "member",
		label: id,
		bucket: "QUICK",
		isShared: true,
		...extra,
	});
	await mockPrisma.presetTask.createMany({
		data: [
			preset("dishes"),
			preset("bins"),
			preset("vacuum"),
			preset("laundry"),
			preset("mopping"),
			preset("archived", { archivedAt: daysAgo(1) }),
			preset("othersPrivate", { createdById: "other", isShared: false }),
			preset("awayTask", { householdId: "away" }),
		],
	});
	const log = (presetId: string, createdAt: Date, extra: object = {}) => ({
		householdId: "home",
		userId: "member",
		presetId,
		points: 3,
		description: presetId,
		createdAt,
		...extra,
	});
	await mockPrisma.pointLog.createMany({
		data: [
			// Dishes: three recent logs, the clear favourite.
			log("dishes", daysAgo(1)),
			log("dishes", daysAgo(2)),
			log("dishes", daysAgo(3), { status: "PENDING" }),
			// Bins and vacuum tie on two; bins was logged more recently.
			log("bins", daysAgo(1)),
			log("bins", daysAgo(4)),
			log("vacuum", daysAgo(5)),
			log("vacuum", daysAgo(6)),
			// Laundry once in the window and many times before it.
			log("laundry", daysAgo(10)),
			...Array.from({ length: 6 }, (_, index) => log("laundry", daysAgo(40 + index))),
			// Mopping only counts once: the others are reverted, rejected, or someone else's.
			log("mopping", daysAgo(2)),
			log("mopping", daysAgo(2), { revertedAt: daysAgo(2) }),
			log("mopping", daysAgo(2), { status: "REJECTED" }),
			log("mopping", daysAgo(2), { userId: "other" }),
			log("mopping", daysAgo(2), { userId: "other" }),
			// Items the member can no longer see never qualify.
			log("archived", daysAgo(1)),
			log("archived", daysAgo(1)),
			log("archived", daysAgo(1)),
			log("archived", daysAgo(1)),
			log("othersPrivate", daysAgo(1)),
			log("othersPrivate", daysAgo(1)),
			log("othersPrivate", daysAgo(1)),
			log("othersPrivate", daysAgo(1)),
			log("awayTask", daysAgo(1), { householdId: "away" }),
		],
	});
});

afterAll(async () => {
	await mockPrisma.$disconnect();
	rmSync(directory, { recursive: true, force: true });
});

test("ranks the member's visible items by logs over the last 30 days", async () => {
	// Laundry and mopping tie on one log in the window; mopping is the more recent.
	expect(await getUsualPresetIds("member", "home", now)).toEqual(["dishes", "bins", "vacuum", "mopping"]);
});

test("ignores logs from before the 30-day window", async () => {
	const later = new Date(now.getTime() + 35 * 24 * 60 * 60 * 1000);
	expect(await getUsualPresetIds("member", "home", later)).toEqual([]);
});

test("returns nothing for a member with no recent logs", async () => {
	expect(await getUsualPresetIds("other", "away", now)).toEqual([]);
});

test("rankUsualPresetIds breaks count ties by the latest log and skips logs without an item", () => {
	const at = (iso: string) => new Date(iso);
	expect(
		rankUsualPresetIds([
			{ presetId: "a", _count: { _all: 2 }, _max: { createdAt: at("2026-12-01") } },
			{ presetId: null, _count: { _all: 9 }, _max: { createdAt: at("2026-12-09") } },
			{ presetId: "b", _count: { _all: 2 }, _max: { createdAt: at("2026-12-05") } },
			{ presetId: "c", _count: { _all: 5 }, _max: { createdAt: at("2026-11-20") } },
		]),
	).toEqual(["c", "b", "a"]);
});
