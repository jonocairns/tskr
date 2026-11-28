import { Temporal } from "@js-temporal/polyfill";
import { expect, test } from "@playwright/test";
import { formatDate, formatDateTime } from "../src/lib/formatDate";
import { getTodoTaskAnchor } from "../src/lib/tasks/href";
import { openDashboard, openTasks, taskTile } from "./support/dashboard";
import { createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE, USERS } from "./support/env";

test.use({ storageState: AUTH_STATE.approver });

test("logs work earlier from To do and chooses an overlapping Quick log occurrence", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([{ user: "approver", role: "APPROVER" }]);
	const timeZone = "Pacific/Auckland";
	const yesterday = Temporal.Now.plainDateISO(timeZone).subtract({ days: 1 });
	const historical = yesterday.subtract({ days: 1 });
	const earlier = historical.subtract({ days: 3 });
	const local = `${yesterday}T12:00`;
	const lateLocal = `${historical}T12:00`;
	const at = (value: string) => new Date(Temporal.ZonedDateTime.from(`${value}[${timeZone}]`).epochMilliseconds);
	const db = getPrisma();
	await db.household.update({ where: { id: householdId }, data: { timeZone } });
	const preset = (label: string) =>
		createPreset({ householdId, createdById: userIds.approver, label, bucket: "QUICK" });
	const assignedAt = at(`${earlier}T09:00`);
	const task = (presetId: string, assignedToId: string | null, isRecurring: boolean) =>
		db.assignedTask.create({
			data: {
				householdId,
				presetId,
				assignedToId,
				assignedById: userIds.approver,
				assignedAt,
				cadenceEndsAt: isRecurring ? null : assignedAt,
				cadenceTarget: 1,
				cadenceIntervalMinutes: 1440,
				isRecurring,
			},
		});
	const schedule = (sourceId: string, hour: string) =>
		db.taskSchedule.create({
			data: {
				sourceId,
				versions: {
					create: {
						firstPosition: 0,
						anchorPosition: 0,
						interval: 1440,
						timeZone,
						opensLocal: `${earlier}T${hour}:00`,
					},
				},
			},
		});
	const daily = await task((await preset("Water herbs")).presetId, userIds.approver, true);
	const { presetId } = await preset("Take recycling out");
	const series = await schedule((await task(presetId, userIds.approver, false)).id, "09");
	await schedule((await task(presetId, userIds.approver, false)).id, "09");
	const moved = await db.assignedTask.create({
		data: {
			householdId,
			presetId,
			assignedToId: userIds.approver,
			assignedById: userIds.approver,
			assignedAt,
			cadenceTarget: 1,
			cadenceIntervalMinutes: 1440,
			occurrenceScheduleId: series.id,
			schedulePosition: 2,
			occurrenceOverridden: true,
			availableAt: at(`${historical}T09:00`),
			expiresAt: at(`${yesterday}T09:00`),
		},
	});

	await openTasks(page, householdId);
	await page.getByRole("button", { name: "Did Water herbs earlier" }).click();
	const dialog = page.getByRole("alertdialog", { name: "Did it earlier" });
	await dialog.getByLabel("When did you do it?").fill(local);
	await dialog.getByRole("button", { name: "Complete", exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("button", { name: "Complete Water herbs", exact: true })).toBeVisible();
	expect(await db.pointLog.findFirst({ where: { householdId, assignedTaskId: daily.id } })).toMatchObject({
		performedAt: at(local),
	});

	const now = new Date();
	const current = await db.assignedTask.findFirstOrThrow({
		where: { occurrenceScheduleId: series.id, availableAt: { lte: now }, expiresAt: { gt: now } },
	});
	await page
		.locator(`#${getTodoTaskAnchor(current.id)}`)
		.getByRole("button", { name: "Did Take recycling out earlier", exact: true })
		.click();
	await dialog.getByLabel("When did you do it?").fill(lateLocal);
	await expect(dialog.getByRole("alert")).toHaveText(
		"Several tasks match this time. Use Did it earlier in Quick log to choose which one to count.",
	);
	await expect(dialog.getByRole("button", { name: "Complete", exact: true })).toBeDisabled();
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

	await openDashboard(page, householdId);
	await page.getByRole("button", { name: "Did it earlier", exact: true }).click();
	await dialog.getByLabel("Task", { exact: true }).selectOption({ label: "Take recycling out" });
	await dialog.getByLabel("When did you do it?").fill(lateLocal);
	const matches = dialog.getByLabel("Count towards");
	await expect(matches.locator("option")).toHaveCount(5);
	const submit = dialog.getByRole("button", { name: "Log task", exact: true });
	await expect(submit).toBeDisabled();
	await expect(matches.locator("option", { hasText: "Log as extra work" })).toHaveCount(1);
	const names = await matches.locator('option[value^="task:"]').allTextContents();
	expect(new Set(names).size).toBe(3);
	const movedDate = formatDate(historical.subtract({ days: 1 }).toString(), { timeZone: "UTC" });
	const name = names.find((label) => label.includes(`Series date ${movedDate}`));
	expect(name).toBeDefined();
	await matches.selectOption({ label: name });
	await expect(matches).toHaveValue(`task:${moved.id}`);

	const stale = dialog.getByRole("alert");
	const refresh = dialog.getByRole("button", { name: "Refresh match" });
	const expectStaleMatch = async () => {
		await submit.click();
		await expect(stale).toHaveText("The matching task changed. Refresh the matches and review them before logging.");
		await expect(submit).toBeDisabled();
		expect(await db.pointLog.count({ where: { householdId, presetId } })).toBe(0);
		await refresh.click();
		await expect(matches).toHaveValue("");
		await expect(submit).toBeDisabled();
	};
	// The moved row retains the same displayed time and assignee while its canonical date changes.
	await db.taskScheduleVersion.update({
		where: { scheduleId_firstPosition: { scheduleId: series.id, firstPosition: 0 } },
		data: { opensLocal: `${earlier.subtract({ days: 1 })}T09:00` },
	});
	await expectStaleMatch();
	const movedOption = matches.locator(`option[value="task:${moved.id}"]`);
	const newSeriesDate = formatDate(historical.subtract({ days: 2 }).toString(), { timeZone: "UTC" });
	await expect(movedOption).toContainText(`Series date ${newSeriesDate}`);
	await matches.selectOption(`task:${moved.id}`);

	const newTime = at(`${historical}T10:00`);
	await db.assignedTask.update({ where: { id: moved.id }, data: { assignedToId: null, intendedAt: newTime } });
	await expectStaleMatch();
	await expect(movedOption).toHaveText(`Open · ${formatDateTime(newTime, { timeZone })}`);
	await matches.selectOption(`task:${moved.id}`);
	await submit.click();
	await expect(dialog).toBeHidden();
	expect(await db.pointLog.findFirst({ where: { householdId, presetId } })).toMatchObject({
		assignedTaskId: moved.id,
		performedAt: at(lateLocal),
	});

	await openTasks(page, householdId, `tab=done&userId=all&from=${historical}&to=${yesterday}`);
	await expect(page.getByText("Water herbs", { exact: true })).toBeVisible();
	await expect(page.getByText("Take recycling out", { exact: true })).toBeVisible();
});

test("previews Morgan's earlier turn from Avery's reassigned calendar task and refreshes a stale match", async ({
	page,
}) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const db = getPrisma();
	const timeZone = "Pacific/Auckland";
	const yesterday = Temporal.Now.plainDateISO(timeZone).subtract({ days: 1 });
	const historicalDay = yesterday.subtract({ days: 1 });
	const historicalLocal = `${historicalDay}T12:00`;
	const at = (value: string) => new Date(Temporal.ZonedDateTime.from(`${value}[${timeZone}]`).epochMilliseconds);
	const label = "Put the bins out";
	const { presetId } = await createPreset({ householdId, createdById: userIds.approver, label, bucket: "QUICK" });
	const opening = at(`${historicalDay}T00:00`);
	const taskData = {
		householdId,
		presetId,
		assignedToId: userIds.member,
		assignedById: userIds.approver,
		assignedAt: opening,
		cadenceTarget: 1,
		cadenceIntervalMinutes: 1440,
	};
	const source = await db.assignedTask.create({
		data: {
			...taskData,
			cadenceEndsAt: opening,
			schedule: {
				create: {
					versions: {
						create: {
							firstPosition: 0,
							anchorPosition: 0,
							interval: 1440,
							timeZone,
							opensLocal: `${historicalDay}T00:00`,
							atLocal: `${historicalDay}T08:00`,
						},
					},
				},
			},
		},
		include: { schedule: true },
	});
	const intendedAt = at(`${historicalDay}T08:00`);
	const historical = await db.assignedTask.create({
		data: {
			...taskData,
			occurrenceScheduleId: source.schedule?.id,
			schedulePosition: 0,
			availableAt: opening,
			intendedAt,
			expiresAt: at(`${yesterday}T00:00`),
		},
	});
	// Future turns follow the series assignee, while Morgan's generated turn keeps its assignee.
	await db.assignedTask.update({ where: { id: source.id }, data: { assignedToId: userIds.approver } });

	await openTasks(page, householdId);
	const earlier = page.getByRole("button", { name: `Did ${label} earlier` });
	await earlier.click();
	const dialog = page.getByRole("alertdialog", { name: "Did it earlier" });
	const submit = dialog.getByRole("button", { name: "Complete", exact: true });
	const when = dialog.getByLabel("When did you do it?");
	await expect(submit).toBeDisabled();
	await when.fill(`${yesterday}T12:00`);
	await expect(dialog.getByText(`Assigned to ${USERS.approver.name}`, { exact: true })).toBeVisible();
	await when.fill(historicalLocal);
	const morgan = dialog.getByText(`Assigned to ${USERS.member.name}`, { exact: true });
	await expect(morgan).toBeVisible();
	await expect(
		dialog.getByText(`Counts towards ${formatDateTime(intendedAt, { timeZone })}`, { exact: true }),
	).toBeVisible();
	await submit.click();
	await expect(dialog).toBeHidden();
	const entry = await db.pointLog.findFirstOrThrow({ where: { householdId } });
	expect(entry).toMatchObject({
		assignedTaskId: historical.id,
		userId: userIds.approver,
		performedAt: at(historicalLocal),
	});
	await expect(page.getByRole("button", { name: `Complete ${label}`, exact: true })).toBeVisible();

	await page
		.getByRole("region", { name: /Notifications/ })
		.getByRole("button", { name: "Undo" })
		.click();
	await expect
		.poll(async () => (await db.pointLog.findUniqueOrThrow({ where: { id: entry.id } })).revertedAt)
		.not.toBeNull();

	await earlier.click();
	await when.fill(historicalLocal);
	await expect(morgan).toBeVisible();
	await db.assignedTask.update({ where: { id: historical.id }, data: { assignedToId: null } });
	await submit.click();
	await expect(dialog.getByRole("alert")).toHaveText(
		"The matching occurrence changed. Refresh the match and review it before completing.",
	);
	await expect(submit).toBeDisabled();
	expect(await db.pointLog.count({ where: { householdId, revertedAt: null } })).toBe(0);
	await dialog.getByRole("button", { name: "Refresh match" }).click();
	await expect(dialog.getByText("Open", { exact: true })).toBeVisible();
	await expect(submit).toBeEnabled();

	const movedTime = at(`${historicalDay}T09:00`);
	await db.assignedTask.update({ where: { id: historical.id }, data: { intendedAt: movedTime } });
	await submit.click();
	await expect(dialog.getByRole("alert")).toHaveText(
		"The matching occurrence changed. Refresh the match and review it before completing.",
	);
	expect(await db.pointLog.count({ where: { householdId, revertedAt: null } })).toBe(0);
	await dialog.getByRole("button", { name: "Refresh match" }).click();
	await expect(
		dialog.getByText(`Counts towards ${formatDateTime(movedTime, { timeZone })}`, { exact: true }),
	).toBeVisible();
	await submit.click();
	await expect(dialog).toBeHidden();
	expect(await db.pointLog.findFirstOrThrow({ where: { householdId, revertedAt: null } })).toMatchObject({
		assignedTaskId: historical.id,
		performedAt: at(historicalLocal),
	});
});

test.describe("personal tasks", () => {
	test.use({ storageState: AUTH_STATE.member });

	test("logs an expired personal task at the first repeated time and can undo it", async ({ page }) => {
		const { householdId } = await createHousehold([
			{ user: "approver", role: "APPROVER" },
			{ user: "member", role: "DOER", requiresApproval: true },
		]);
		const db = getPrisma();
		await db.household.update({ where: { id: householdId }, data: { timeZone: "America/Havana" } });
		const label = "Water the seedlings";
		await openTasks(page, householdId);
		const name = page.getByRole("textbox", { name: "Task name" });
		await name.fill(label);
		await name.press("Enter");
		const complete = page.getByRole("button", { name: `Complete ${label}` });
		await expect(complete).toBeVisible();

		const task = await db.assignedTask.findFirstOrThrow({ where: { householdId }, include: { preset: true } });
		expect(task.preset).toMatchObject({ isShared: false, showInQuickLog: false });
		// Place creation before the historic timing window so the real timing form can save its cutoff.
		await db.assignedTask.update({ where: { id: task.id }, data: { assignedAt: new Date("2025-11-01T22:00:00Z") } });
		await page.getByRole("button", { name: `Task details for ${label}` }).click();
		await page.getByText("More timing", { exact: true }).click();
		await page.getByLabel("Show on To do (optional)", { exact: true }).fill("2025-11-02T00:30");
		await page.getByLabel("Expires at (optional)", { exact: true }).fill("2025-11-02T01:30");
		await page.getByRole("button", { name: "Save timing", exact: true }).click();
		await expect(complete).toHaveCount(0);
		await openDashboard(page, householdId);
		await expect(taskTile(page, label)).toHaveCount(0);

		await openTasks(page, householdId);
		await page.getByText("My scheduled tasks", { exact: true }).click();
		// At the second 00:15, the first 00:45 has passed and the second one is still ahead.
		await page.clock.setFixedTime(new Date("2025-11-02T05:15:00Z"));
		const earlier = page.getByRole("button", { name: `Did ${label} earlier` });
		await earlier.click();
		const dialog = page.getByRole("alertdialog", { name: "Did it earlier" });
		const when = dialog.getByLabel("When did you do it?");
		const submit = dialog.getByRole("button", { name: "Complete", exact: true });
		await when.fill("2025-03-09T00:45");
		await expect(dialog.getByText("Choose a valid time in the past.")).toBeVisible();
		await expect(submit).toBeDisabled();
		await when.fill("2025-11-02T00:45");
		const fold = dialog.getByLabel("This time occurs twice. Which one did you mean?");
		await expect(fold.locator("option", { hasText: "Second time (UTC-05:00)" })).toBeDisabled();
		await expect(submit).toBeDisabled();
		await fold.selectOption({ label: "First time (UTC-04:00)" });
		await submit.click();
		await expect(dialog).toBeHidden();
		await expect(page.getByText("Submitted for approval", { exact: true })).toBeVisible();
		const log = await db.pointLog.findFirstOrThrow({ where: { assignedTaskId: task.id } });
		expect(log).toMatchObject({ status: "PENDING", performedAt: new Date("2025-11-02T04:45:00Z") });
		await expect(earlier).toHaveCount(0);

		await page
			.getByRole("region", { name: /Notifications/ })
			.getByRole("button", { name: "Undo" })
			.click();
		await expect
			.poll(async () => (await db.pointLog.findUniqueOrThrow({ where: { id: log.id } })).revertedAt)
			.not.toBeNull();
		await expect(earlier).toBeVisible();
	});
});
