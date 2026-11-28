import { Temporal } from "@js-temporal/polyfill";
import { expect, test } from "@playwright/test";
import { openTasks } from "./support/dashboard";
import { createAssignment, createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE } from "./support/env";

test.use({ storageState: AUTH_STATE.approver });

test("moves one calendar occurrence without moving the next pickup", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([{ user: "approver", role: "APPROVER" }]);
	const { presetId } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label: "Put the bins out",
		bucket: "QUICK",
	});
	await createAssignment({ householdId, presetId, assignedToId: null, assignedById: userIds.approver });

	const today = Temporal.Now.plainDateISO("Pacific/Auckland");
	const tuesday = today.add({ days: ((2 - today.dayOfWeek + 7) % 7) + 7 });
	const wednesday = tuesday.add({ days: 1 });
	const thursday = tuesday.add({ days: 2 });

	await openTasks(page, householdId, "tab=manage&userId=all");
	const details = page.getByRole("button", { name: "Task details for Put the bins out" });
	const editor = page.getByRole("dialog", { name: "Task details for Put the bins out" });
	await details.click();
	await editor.getByRole("button", { name: "Repeat on a calendar" }).click();
	await editor.getByLabel("Repeats").selectOption({ label: "Weekly" });
	await expect(editor.getByLabel("Show on To do (optional)")).toBeHidden();
	await editor.getByText("More timing", { exact: true }).click();
	await editor.getByLabel("Show on To do (optional)").fill(`${tuesday}T18:00`);
	await editor.getByLabel("By (optional)", { exact: true }).fill(`${wednesday}T07:00`);
	await editor.getByLabel("Remind me").selectOption("DEADLINE");
	await editor.getByLabel("Minutes before deadline").fill("660");
	await editor.getByRole("combobox", { name: "Remind", exact: true }).selectOption({ label: "Avery Approver" });
	// The summary follows the form without a separate preview step.
	await expect(editor).toContainText("Next occurrence");
	await expect(editor).toContainText(/Due .*07:00/);
	await expect(editor).toContainText(/Reminds Avery Approver .*20:00/);
	await editor.getByRole("button", { name: "Save task details" }).click();
	await expect(editor).toBeHidden();
	await expect(page.getByRole("row").filter({ hasText: "Put the bins out" })).toContainText("Calendar schedule");

	const occurrences = () =>
		getPrisma().assignedTask.findMany({
			where: { householdId, occurrenceScheduleId: { not: null } },
			orderBy: { schedulePosition: "asc" },
		});
	const [first, following] = await occurrences();
	await details.click();
	await expect(editor.getByRole("button", { name: "This occurrence" })).toHaveAttribute("aria-pressed", "true");
	await expect(editor.getByRole("button", { name: "Entire series" })).toBeVisible();
	await expect(editor.getByLabel("By (optional)", { exact: true })).toHaveValue(`${wednesday}T07:00`);
	// A saved visibility time opens the extra fields.
	await editor.getByLabel("Show on To do (optional)").fill(`${wednesday}T18:00`);
	await editor.getByLabel("By (optional)", { exact: true }).fill(`${thursday}T07:00`);
	await expect(editor).toContainText(new RegExp(`Due on \\D*${thursday.day}\\b`));
	await expect(editor).toContainText(/Reminds Avery Approver .*20:00/);
	await editor.getByRole("button", { name: "Save timing" }).click();
	await expect(editor).toBeHidden();

	const [moved, unchanged] = await occurrences();
	expect(moved.id).toBe(first.id);
	expect(moved.schedulePosition).toBe(first.schedulePosition);
	expect(moved.dueAt?.getTime()).toBe(
		Temporal.ZonedDateTime.from(`${thursday}T07:00[Pacific/Auckland]`).epochMilliseconds,
	);
	expect(unchanged).toMatchObject({ id: following.id, dueAt: following.dueAt });

	await details.click();
	await editor.getByRole("button", { name: "Skip occurrence" }).click();
	await editor.getByRole("button", { name: "Skip", exact: true }).click();
	await expect(editor).toBeHidden();
	expect((await occurrences())[0].skippedAt).not.toBeNull();
	await openTasks(page, householdId);
	await expect(page.getByRole("button", { name: "Complete Put the bins out" })).toHaveCount(0);
});

test("keeps a deadline-only calendar task folded when reopened", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([{ user: "approver", role: "APPROVER" }]);
	const { presetId } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label: "Water the garden",
		bucket: "QUICK",
	});
	await createAssignment({ householdId, presetId, assignedToId: null, assignedById: userIds.approver });
	const nextWeek = Temporal.Now.plainDateISO("Pacific/Auckland").add({ weeks: 1 });

	await openTasks(page, householdId, "tab=manage&userId=all");
	const details = page.getByRole("button", { name: "Task details for Water the garden" });
	const editor = page.getByRole("dialog", { name: "Task details for Water the garden" });
	const show = editor.getByLabel("Show on To do (optional)");
	await details.click();
	await editor.getByRole("button", { name: "Repeat on a calendar" }).click();
	await expect(editor.getByText("Add at least one of By, At or Show on To do.")).toBeVisible();
	await editor.getByLabel("By (optional)", { exact: true }).fill(`${nextWeek}T07:00`);
	await expect(editor).toContainText("Next occurrence");
	await editor.getByRole("button", { name: "Save timing" }).click();
	await expect(editor).toBeHidden();

	const occurrence = () =>
		getPrisma().assignedTask.findFirstOrThrow({
			where: { householdId, occurrenceScheduleId: { not: null } },
			orderBy: { schedulePosition: "asc" },
		});
	const saved = await occurrence();
	expect(saved.availableAt?.getTime()).toBe(
		Temporal.ZonedDateTime.from(`${nextWeek}T00:00[Pacific/Auckland]`).epochMilliseconds,
	);

	// The stored midnight opening is the default, so it stays out of the way for the occurrence and the series.
	await details.click();
	await expect(editor.getByRole("button", { name: "This occurrence" })).toHaveAttribute("aria-pressed", "true");
	await expect(editor.getByLabel("By (optional)", { exact: true })).toHaveValue(`${nextWeek}T07:00`);
	await expect(show).toBeHidden();
	await editor.getByRole("button", { name: "Entire series" }).click();
	await expect(editor.getByLabel("By (optional)", { exact: true })).toHaveValue(`${nextWeek}T07:00`);
	await expect(show).toBeHidden();
	await editor.getByRole("button", { name: "This occurrence" }).click();
	await editor.getByText("More timing", { exact: true }).click();
	await expect(show).toHaveValue("");
	await expect(editor.getByText("Shows from midnight on the day of its At or By time.")).toBeVisible();

	// Saving the untouched form resubmits the stored opening and does not mark a moved occurrence.
	await editor.getByRole("button", { name: "Save timing" }).click();
	await expect(editor).toBeHidden();
	expect(await occurrence()).toMatchObject({
		id: saved.id,
		availableAt: saved.availableAt,
		expiresAt: saved.expiresAt,
		occurrenceOverridden: false,
	});
});
