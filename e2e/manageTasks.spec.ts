import { expect, test } from "@playwright/test";
import { expectBalance, openDashboard, openTasks } from "./support/dashboard";
import { createAssignment, createHousehold, createPreset } from "./support/db";
import { AUTH_STATE } from "./support/env";

test.use({ storageState: AUTH_STATE.member });

test("completes an assigned task from the dashboard and undoes it from the toast", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const { presetId } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label: "Feed the cat",
		bucket: "QUICK",
	});
	await createAssignment({ householdId, presetId, assignedToId: userIds.member, assignedById: userIds.approver });

	await openDashboard(page, householdId);
	await expectBalance(page, 0);

	await page.getByRole("button", { name: "Complete Feed the cat" }).click();

	await expectBalance(page, 3);
	await expect(page.getByRole("button", { name: "Complete Feed the cat" })).toHaveCount(0);

	// The whole card completes on one tap, so its toast offers Undo like Quick log.
	await page
		.getByRole("region", { name: /Notifications/ })
		.getByRole("button", { name: "Undo" })
		.click();
	await expectBalance(page, 0);
	await expect(page.getByRole("button", { name: "Complete Feed the cat" })).toBeVisible();
});

test.describe("as an approver", () => {
	test.use({ storageState: AUTH_STATE.approver });

	test("creates a task from an empty household dashboard", async ({ page }) => {
		const { householdId } = await createHousehold([
			{ user: "approver", role: "APPROVER" },
			{ user: "member", role: "DOER" },
		]);

		// Reach the form from the dashboard board, after hydration.
		await openDashboard(page, householdId);
		await expect(page.getByText("No tasks to do right now.")).toBeVisible();
		await expect(page.getByText("To do", { exact: true })).toBeVisible();
		await page.getByRole("link", { name: "Add task" }).click();
		await expect(page).toHaveURL(new RegExp(`/${householdId}/tasks[?]tab=manage$`));

		// New task is the default, so the name field is ready straight away.
		await expect(page.getByRole("combobox", { name: "Task", exact: true })).toHaveText("New task…");
		await page.getByLabel("Task name").fill("Water the plants");
		await page.getByRole("button", { name: "Add task" }).click();

		// The form resets for the next task and the button confirms in place.
		await expect(page.getByText("Water the plants added to All tasks.")).toBeVisible();
		await expect(page.getByRole("button", { name: "Added" })).toBeVisible();
		await expect(page.getByLabel("Task name")).toHaveValue("");
		await expect(page.getByLabel("Task name")).toBeFocused();
		await expect(page.getByRole("combobox", { name: "Task", exact: true })).toHaveText("New task…");
		await expect(page.getByText("All tasks", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Edit Water the plants" })).toBeVisible();
		await expect(page.getByRole("combobox", { name: "Member", exact: true })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Date range" })).toHaveCount(0);

		await openTasks(page, householdId, "", "assignments");
		await expect(page).toHaveURL(new RegExp(`/${householdId}/tasks[?]tab=manage$`));
		await expect(page.getByRole("link", { name: "Manage", exact: true })).toHaveAttribute("aria-current", "page");

		// The new task is on the approver's own board, ready to complete.
		await openDashboard(page, householdId);
		await expect(page.getByRole("button", { name: "Complete Water the plants" })).toBeVisible();
		await page.getByRole("button", { name: "Complete Water the plants" }).click();
		await expect(page.getByText("No tasks to do right now.")).toBeVisible();

		// Fulfilled tasks remain manageable, independent of member and display range.
		const rangeQuery = "userId=all&from=2020-01-01&to=2020-01-02";
		await openTasks(page, householdId, `tab=manage&${rangeQuery}`);
		const card = page.getByRole("button", { name: "Edit Water the plants" });
		await expect(card).toContainText("Done this cycle");
		await expect(page.getByRole("link", { name: "Done", exact: true })).toHaveAttribute(
			"href",
			`/${householdId}/tasks?tab=done&${rangeQuery}`,
		);

		// Removing happens from the task's sheet, behind a confirmation.
		await card.click();
		await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
		await expect(page.getByRole("alertdialog")).toContainText("Its completions stay in Done.");
		await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
		await expect(page.getByText("Task removed", { exact: true }).first()).toBeVisible();
		await expect(page.getByRole("button", { name: "Edit Water the plants" })).toHaveCount(0);
		// It was the only task, so focus falls back to the list's heading.
		await expect(page.getByText("All tasks", { exact: true })).toBeFocused();
		await openTasks(page, householdId, "tab=done&userId=all");
		const completion = page.getByRole("listitem").filter({ hasText: "Water the plants" });
		await expect(completion).toBeVisible();
		// Avery completed their own task, so the row names them once.
		await expect(completion).toContainText("Avery Approver");
		await expect(completion).not.toContainText("Assigned to");
		await expect(page.getByText("Quick log", { exact: true })).toHaveCount(0);
	});

	test("edits a task in a sheet without losing unsaved changes", async ({ page }) => {
		const { householdId, userIds } = await createHousehold([
			{ user: "approver", role: "APPROVER" },
			{ user: "member", role: "DOER" },
		]);
		for (const [label, assignedToId] of [
			["Feed the cat", null],
			["Do the dishes", userIds.approver],
			["Vacuum the lounge", userIds.approver],
		] as const) {
			const { presetId } = await createPreset({ householdId, createdById: userIds.approver, label, bucket: "QUICK" });
			await createAssignment({ householdId, presetId, assignedToId, assignedById: userIds.approver });
		}
		await openTasks(page, householdId, "tab=manage");
		const group = (name: string) => page.getByRole("region", { name: new RegExp(`^${name}`) });
		const editButton = (label: string) => page.getByRole("button", { name: `Edit ${label}` });
		const sheet = page.getByRole("dialog");

		// With tasks listed, the add form waits behind one bar so the list comes first.
		await expect(page.getByLabel("Task name")).toHaveCount(0);
		await expect(group("Yours").getByRole("button", { name: /^Edit / })).toHaveCount(2);
		await expect(group("Open")).toContainText("Feed the cat");

		// Closing with unsaved changes asks first, and keeping them carries on where you were.
		await editButton("Vacuum the lounge").click();
		await expect(sheet).toContainText("Vacuum the lounge");
		await sheet.getByRole("combobox", { name: "Assignee" }).click();
		await page.getByRole("option", { name: "Morgan Member" }).click();
		// The select hands focus back to its trigger a tick after closing; the sheet remembers what had focus when
		// Escape asks to discard, so wait for it.
		await expect(sheet.getByRole("combobox", { name: "Assignee" })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("alertdialog")).toContainText("Discard changes?");
		await page.getByRole("button", { name: "Keep editing" }).click();
		await expect(sheet.getByRole("combobox", { name: "Assignee" })).toHaveText("Morgan Member");
		await expect(sheet.getByRole("combobox", { name: "Assignee" })).toBeFocused();

		// Saving moves the task to its new assignee and puts focus back on it.
		await sheet.getByRole("button", { name: "Save", exact: true }).click();
		await expect(sheet).toHaveCount(0);
		await expect(group("Morgan Member").getByRole("button", { name: "Edit Vacuum the lounge" })).toBeVisible();
		await expect(editButton("Vacuum the lounge")).toBeFocused();

		// Discarding leaves the task as it was.
		await editButton("Do the dishes").click();
		await sheet.getByRole("combobox", { name: "Repeats" }).click();
		await page.getByRole("option", { name: "Daily" }).click();
		await sheet.getByRole("button", { name: "Cancel" }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
		await expect(sheet).toHaveCount(0);
		await expect(editButton("Do the dishes")).toContainText("One-off");
		await expect(editButton("Do the dishes")).toBeFocused();

		// Removing a task moves focus to the next card in the list.
		await editButton("Do the dishes").click();
		await sheet.getByRole("button", { name: "Remove", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
		await expect(editButton("Do the dishes")).toHaveCount(0);
		await expect(editButton("Feed the cat")).toBeFocused();

		// The add bar opens the form, ready for a name.
		await page.getByRole("button", { name: "Add task", exact: true }).click();
		await expect(page.getByLabel("Task name")).toBeFocused();
	});
});
