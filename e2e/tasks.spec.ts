import { expect, test } from "@playwright/test";
import { openDashboard, openTasks, taskTile } from "./support/dashboard";
import { createApprovedLog, createAssignment, createHousehold, createPreset } from "./support/db";
import { AUTH_STATE, USERS } from "./support/env";

test.use({ storageState: AUTH_STATE.member });

test("redirects week ranges to Done and lists assigned work on To do", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const { presetId } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label: "Water the plants",
		bucket: "QUICK",
	});
	await createAssignment({ householdId, presetId, assignedToId: userIds.member, assignedById: userIds.approver });
	await createApprovedLog({ householdId, userId: userIds.member, description: "Wiped the bench", bucket: "QUICK" });

	await openTasks(page, householdId, "preset=calendarWeek&userId=all", "week");
	await expect(page).toHaveURL(new RegExp(`/${householdId}/tasks\\?preset=calendarWeek&userId=all&tab=done$`));
	await expect(page.getByRole("link", { name: "Done", exact: true })).toHaveAttribute("aria-current", "page");
	await expect(page.getByText("Wiped the bench", { exact: true })).toBeVisible();
	await expect(page.getByText("Quick log", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "Complete Water the plants" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "This week", exact: true })).toBeVisible();

	await page.getByRole("link", { name: "To do", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`/${householdId}/tasks\\?userId=all&preset=calendarWeek$`));
	await expect(page.getByRole("combobox", { name: "Member" })).toBeVisible();
	await expect(page.getByRole("button", { name: "This week", exact: true })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Complete Water the plants" })).toBeVisible();

	// DOERs fall back before any management controls are loaded.
	await openTasks(page, householdId, "tab=manage&userId=all");
	await expect(page.getByRole("link", { name: "Manage", exact: true })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "To do", exact: true })).toHaveAttribute("aria-current", "page");
	await expect(page.getByRole("form", { name: "Add task" })).toBeVisible();
	await openTasks(page, householdId, "", "assignments");
	await expect(page).toHaveURL(new RegExp(`/${householdId}/tasks$`));

	// A historical Done range must never hide today's outstanding work.
	await openTasks(page, householdId, `userId=${userIds.member}&from=2020-01-01&to=2020-01-02`);
	await page.getByRole("button", { name: "Complete Water the plants" }).click();
	await expect(page.getByText("No tasks to do right now.")).toBeVisible();
});

test("adds a personal task from another member's view and undoes a pending completion from Done", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER", requiresApproval: true },
	]);
	const label = "Fold the towels";
	const otherLabel = "Water the plants";
	const { presetId } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label: otherLabel,
		bucket: "ROUTINE",
	});
	await createAssignment({ householdId, presetId, assignedToId: userIds.approver, assignedById: userIds.approver });
	await openTasks(page, householdId, `userId=${userIds.approver}`);
	const name = page.getByRole("textbox", { name: "Task name" });
	await name.fill(label);
	await name.press("Enter");
	await expect(page.getByText("Added to your list", { exact: true })).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`userId=${userIds.approver}$`));
	const complete = page.getByRole("button", { name: `Complete ${label}` });
	await expect(complete).toHaveCount(0);

	await page.getByRole("button", { name: `Complete ${otherLabel}` }).click();
	const confirm = page.getByRole("alertdialog");
	await expect(confirm).toContainText(`assigned to ${USERS.approver.name}`);
	await confirm.getByRole("button", { name: "Complete", exact: true }).click();
	await expect(page.getByText(`Awaiting approval, done by ${USERS.member.name}`)).toBeVisible();

	await openTasks(page, householdId, `userId=${userIds.member}`);
	await expect(page.getByRole("heading", { name: "Yours" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Save to Quick log" })).toHaveCount(0);
	await complete.click();
	await expect(page.getByText("Submitted for approval", { exact: true })).toBeVisible();
	await expect(complete).toHaveCount(0);
	await page.getByRole("link", { name: "Done", exact: true }).click();
	const done = page.getByRole("listitem").filter({ hasText: label });
	await expect(done).toContainText("Pending approval");
	await expect(done).toContainText("3 pts");
	await expect(done.getByRole("button", { name: "Save to Quick log" })).toHaveCount(0);
	const otherCompletion = page.getByRole("listitem").filter({ hasText: otherLabel });
	await expect(otherCompletion).toContainText(`Completed by ${USERS.member.name}`);
	await expect(otherCompletion).toContainText(`Assigned to ${USERS.approver.name}`);

	await page
		.getByRole("region", { name: /Notifications/ })
		.getByRole("button", { name: "Undo" })
		.click();
	await expect(done).toHaveCount(0);
	await expect(otherCompletion).toBeVisible();
	await page.getByRole("link", { name: "To do", exact: true }).click();
	await expect(complete).toBeVisible();
});

test.describe("as an approver", () => {
	test.use({ storageState: AUTH_STATE.approver });

	test("saves a completed list-only task from Done and Quick logs a shared suggestion", async ({ page }) => {
		const { householdId, userIds } = await createHousehold([{ user: "approver", role: "APPROVER" }]);
		const sharedLabel = "Fold the linens";
		const typedLabel = "Fold the throws";
		await createPreset({ householdId, createdById: userIds.approver, label: sharedLabel, bucket: "ROUTINE" });
		await openTasks(page, householdId);
		const name = page.getByRole("textbox", { name: "Task name" });
		await name.fill("Fold");
		await page.getByRole("button", { name: `Use ${sharedLabel}` }).click();
		await expect(page.getByRole("button", { name: `Complete ${sharedLabel}` })).toBeVisible();
		await name.fill(typedLabel);
		await name.press("Enter");
		await expect(page.getByRole("button", { name: `Complete ${typedLabel}` })).toBeVisible();

		await openDashboard(page, householdId);
		await expect(taskTile(page, typedLabel)).toHaveCount(0);
		await taskTile(page, sharedLabel).click();
		await expect(page.getByText(`Counted towards ${sharedLabel}`, { exact: true })).toBeVisible();

		await openTasks(page, householdId);
		const complete = page.getByRole("button", { name: `Complete ${typedLabel}` });
		await expect(page.getByRole("button", { name: "Save to Quick log" })).toBeVisible();
		await complete.click();
		await expect(complete).toHaveCount(0);
		await page.getByRole("link", { name: "Done", exact: true }).click();
		const done = page.getByRole("listitem").filter({ hasText: typedLabel });
		await expect(done).toBeVisible();
		await expect(done).not.toContainText("Pending approval");
		const save = done.getByRole("button", { name: "Save to Quick log" });
		const sharedDone = page.getByRole("listitem").filter({ hasText: sharedLabel });
		await expect(sharedDone).toBeVisible();
		await expect(sharedDone.getByRole("button", { name: "Save to Quick log" })).toHaveCount(0);
		await save.click();
		await expect(page.getByText("Saved to Quick log", { exact: true })).toBeVisible();
		await expect(save).toHaveCount(0);
		await openDashboard(page, householdId);
		await expect(taskTile(page, typedLabel)).toBeVisible();
	});
});
