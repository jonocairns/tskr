import { Temporal } from "@js-temporal/polyfill";
import { expect, test } from "@playwright/test";
import { openTasks } from "./support/dashboard";
import { createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE } from "./support/env";

test.use({ storageState: AUTH_STATE.approver });

test("schedules from the date worked and refreshes a stale Manage assignee edit", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([{ user: "approver", role: "APPROVER" }]);
	const db = getPrisma();
	const timeZone = "Pacific/Auckland";
	await db.household.update({ where: { id: householdId }, data: { timeZone } });
	const label = "Change the sheets";
	const { presetId } = await createPreset({ householdId, createdById: userIds.approver, label, bucket: "QUICK" });
	const today = Temporal.Now.plainDateISO(timeZone);
	const worked = today.subtract({ days: ((today.dayOfWeek + 4) % 7) + 1 }); // Most recent Tuesday before today.
	const at = (local: string) => new Date(Temporal.ZonedDateTime.from(`${local}[${timeZone}]`).epochMilliseconds);
	const task = await db.assignedTask.create({
		data: {
			householdId,
			presetId,
			assignedById: userIds.approver,
			assignedToId: userIds.approver,
			assignedAt: at(`${worked}T08:00`),
			cadenceTarget: 1,
			cadenceIntervalMinutes: 10080,
		},
	});

	await openTasks(page, householdId, "tab=manage&userId=all");
	const details = page.getByRole("button", { name: `Task details for ${label}` });
	const editor = page.getByRole("dialog", { name: `Task details for ${label}` });
	await details.click();
	await editor.getByRole("combobox", { name: "Repeat", exact: true }).selectOption({ label: "After completion" });
	await editor.getByRole("combobox", { name: "Repeat interval" }).selectOption({ label: "Fortnightly" });
	await editor.getByRole("button", { name: "Save repeat" }).click();
	await expect(editor).toBeHidden();
	const row = page.getByRole("row").filter({ hasText: label });
	await expect(row).toContainText("After completion · Fortnightly");
	const assignee = row.getByRole("combobox", { name: `Assignee for ${label}` });
	await assignee.click();
	await page.getByRole("option", { name: "Open" }).click();

	const todo = await page.context().newPage();
	await openTasks(todo, householdId);
	await todo.getByRole("button", { name: `Did ${label} earlier` }).click();
	const complete = todo.getByRole("alertdialog", { name: "Did it earlier" });
	await complete.getByLabel("When did you do it?").fill(`${worked}T12:00`);
	await complete.getByRole("button", { name: "Complete", exact: true }).click();
	await expect(complete).toBeHidden();
	await expect(todo.getByRole("button", { name: `Complete ${label}`, exact: true })).toHaveCount(0);
	await todo.close();

	const next = await db.assignedTask.findUniqueOrThrow({ where: { completionRepeatFromId: task.id } });
	const due = at(`${worked.add({ days: 14 })}T00:00`);
	expect(next).toMatchObject({ availableAt: due, dueAt: due });
	expect(await db.pointLog.findFirst({ where: { householdId, assignedTaskId: task.id } })).toMatchObject({
		performedAt: at(`${worked}T12:00`),
	});
	await expect(row).toHaveAttribute("data-task-id", task.id);
	await row.getByRole("button", { name: /^Save/ }).click();
	await expect(
		page.getByText("This task advanced to its next occurrence. Change the assignee on the current task."),
	).toBeVisible();
	await expect(row).toHaveAttribute("data-task-id", next.id);
	await expect(assignee).not.toHaveText("Open");
	await details.click();
	await expect(editor).toContainText(/Due on /);
});
