import { Temporal } from "@js-temporal/polyfill";
import { expect, test } from "@playwright/test";
import { openTasks } from "./support/dashboard";
import { createAssignment, createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE, USERS } from "./support/env";

test.use({ storageState: AUTH_STATE.approver });

test("orders a calendar rotation and reassigns only one occurrence from task details", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const label = "Take out the recycling";
	const { presetId } = await createPreset({ householdId, createdById: userIds.approver, label, bucket: "QUICK" });
	await createAssignment({ householdId, presetId, assignedToId: null, assignedById: userIds.approver });
	const nextWeek = Temporal.Now.plainDateISO("Pacific/Auckland").add({ weeks: 1 });
	const occurrences = () =>
		getPrisma().assignedTask.findMany({
			where: { householdId, occurrenceScheduleId: { not: null } },
			orderBy: { schedulePosition: "asc" },
		});

	await openTasks(page, householdId, "tab=manage&userId=all");
	const details = page.getByRole("button", { name: `Task details for ${label}` });
	const editor = page.getByRole("dialog", { name: `Task details for ${label}` });
	await details.click();
	await editor.getByRole("button", { name: "Repeat on a calendar" }).click();
	await editor.getByLabel("Assign to").selectOption({ label: "Rotate assignees" });
	await editor.getByLabel("Add someone to the rotation").selectOption({ label: USERS.member.name });
	await editor.getByLabel("Add someone to the rotation").selectOption({ label: USERS.approver.name });
	await editor.getByRole("button", { name: `Move ${USERS.approver.name} up` }).click();
	await editor.getByLabel("Repeats").selectOption({ label: "Weekly" });
	await editor.getByLabel("Show on To do").fill(`${nextWeek}T18:00`);
	await editor.getByRole("button", { name: "Save changes" }).click();
	await expect(editor).toBeHidden();
	await expect(page.getByRole("row").filter({ hasText: label })).toContainText("Rotate assignees");
	const [first, second] = await occurrences();
	expect(first).toMatchObject({ schedulePosition: 0, assignedToId: userIds.approver });
	expect(second).toMatchObject({ schedulePosition: 1, assignedToId: userIds.member });

	await details.click();
	await expect(editor.getByLabel("Assign to").locator("option:checked")).toHaveText(
		`Follow series (${USERS.approver.name})`,
	);
	await editor.getByLabel("Assign to").selectOption({ label: "Open" });
	await editor.getByRole("button", { name: "Save changes" }).click();
	await expect(editor).toBeHidden();
	const [updated, unchanged] = await occurrences();
	expect(updated).toMatchObject({ id: first.id, assignedToId: null, availableAt: first.availableAt });
	expect(unchanged).toEqual(second);
});
