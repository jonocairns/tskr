import { Temporal } from "@js-temporal/polyfill";
import { expect, test } from "@playwright/test";
import { openDashboard, openTasks } from "./support/dashboard";
import { createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE } from "./support/env";

test.use({ storageState: AUTH_STATE.approver });

test("logs work earlier from To do and chooses an overlapping Quick log occurrence", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([{ user: "approver", role: "APPROVER" }]);
	const timeZone = "Pacific/Auckland";
	const yesterday = Temporal.Now.plainDateISO(timeZone).subtract({ days: 1 });
	const earlier = yesterday.subtract({ days: 3 });
	const local = `${yesterday}T12:00`;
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
	await schedule((await task(presetId, userIds.approver, false)).id, "09");
	const openSeries = await schedule((await task(presetId, null, false)).id, "10");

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

	await openDashboard(page, householdId);
	await page.getByRole("button", { name: "Did it earlier", exact: true }).click();
	await dialog.getByLabel("Task", { exact: true }).selectOption({ label: "Take recycling out" });
	await dialog.getByLabel("When did you do it?").fill(local);
	const matches = dialog.getByLabel("Count towards");
	await expect(matches.locator("option")).toHaveCount(4);
	const submit = dialog.getByRole("button", { name: "Log task", exact: true });
	await expect(submit).toBeDisabled();
	await expect(matches.locator("option", { hasText: "Log as extra work" })).toHaveCount(1);
	await matches.selectOption({
		label:
			(
				await matches
					.locator("option")
					.filter({ hasText: /^Open / })
					.textContent()
			)?.trim() ?? "",
	});
	await submit.click();
	await expect(dialog).toBeHidden();
	const chosen = await db.assignedTask.findUniqueOrThrow({
		where: { occurrenceScheduleId_schedulePosition: { occurrenceScheduleId: openSeries.id, schedulePosition: 3 } },
	});
	expect(await db.pointLog.findFirst({ where: { householdId, presetId } })).toMatchObject({
		assignedTaskId: chosen.id,
		performedAt: at(local),
	});

	await openTasks(page, householdId, `tab=done&userId=all&from=${yesterday}&to=${yesterday}`);
	await expect(page.getByText("Water herbs", { exact: true })).toBeVisible();
	await expect(page.getByText("Take recycling out", { exact: true })).toBeVisible();
});
