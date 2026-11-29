import { Temporal } from "@js-temporal/polyfill";
import { expect, test } from "@playwright/test";
import { openDashboard, openTasks } from "./support/dashboard";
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
	await createAssignment({ householdId, presetId, assignedToId: userIds.member, assignedById: userIds.approver });
	const nextWeek = Temporal.Now.plainDateISO("Pacific/Auckland").add({ weeks: 1 });
	const occurrences = () =>
		getPrisma().assignedTask.findMany({
			where: { householdId, occurrenceScheduleId: { not: null } },
			orderBy: { schedulePosition: "asc" },
		});

	await openTasks(page, householdId, "tab=manage&userId=all");
	const details = page.getByRole("button", { name: `Task details for ${label}` });
	const editor = page.getByRole("dialog", { name: label });
	await details.click();
	await editor.getByRole("radio", { name: "Every week" }).click();
	await editor.getByLabel("Assign to").selectOption({ label: "Rotate assignees" });
	await editor.getByLabel("Add someone to the rotation").selectOption({ label: USERS.member.name });
	await editor.getByLabel("Add someone to the rotation").selectOption({ label: USERS.approver.name });
	await editor.getByRole("button", { name: `Move ${USERS.approver.name} up` }).click();
	await editor.getByLabel("Repeats").selectOption({ label: "Weekly" });
	await editor.getByText("More timing", { exact: true }).click();
	await editor.getByLabel("Show on To do").fill(`${nextWeek}T18:00`);
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();
	await expect(page.getByRole("row").filter({ hasText: label })).toContainText("Rotate assignees");
	const [first, second] = await occurrences();
	expect(first).toMatchObject({ schedulePosition: 0, assignedToId: userIds.approver });
	expect(second).toMatchObject({ schedulePosition: 1, assignedToId: userIds.member });

	await details.click();
	await editor.getByRole("radio", { name: /^Just / }).check();
	const follow = editor.getByRole("radio", { name: `Follow the turns ${USERS.approver.name}` });
	await expect(follow).toBeChecked();
	await editor.getByRole("radio", { name: "Open", exact: true }).check();
	await expect(editor).toContainText(`(instead of ${USERS.approver.name})`);
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();
	const [updated, unchanged] = await occurrences();
	expect(updated).toMatchObject({ id: first.id, assignedToId: null, availableAt: first.availableAt });
	expect(unchanged).toEqual(second);

	await getPrisma().householdMember.deleteMany({ where: { householdId, userId: userIds.member } });
	await openTasks(page, householdId, "tab=manage&userId=all");
	await details.click();
	await expect(editor.getByRole("radio", { name: "All upcoming" })).toBeChecked();
	await editor.getByLabel("Assign to").selectOption({ label: "Same each time (Open)" });
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();
	await expect(page.getByRole("row").filter({ hasText: label })).toContainText("Open");
	expect(await occurrences()).toMatchObject([
		{ id: first.id, assignedToId: null },
		{ id: second.id, assignedToId: null },
	]);
});

test("reassigns a reopened turn while its recorded timing stays locked", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER", requiresApproval: true },
	]);
	const label = "Check the mail";
	const { presetId, points } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label,
		bucket: "QUICK",
	});
	const prisma = getPrisma();
	const opened = Temporal.Now.zonedDateTimeISO("Pacific/Auckland").subtract({ hours: 1 });
	await prisma.assignedTask.create({
		data: {
			householdId,
			presetId,
			assignedToId: userIds.member,
			assignedById: userIds.approver,
			assignedAt: new Date(opened.epochMilliseconds),
			cadenceEndsAt: new Date(opened.epochMilliseconds),
			cadenceTarget: 1,
			cadenceIntervalMinutes: 10080,
			isRecurring: false,
			schedule: {
				create: {
					versions: {
						create: {
							firstPosition: 0,
							anchorPosition: 0,
							timeZone: opened.timeZoneId,
							interval: 10080,
							opensLocal: opened.toPlainDateTime().toString({ smallestUnit: "minute" }),
						},
					},
				},
			},
		},
	});
	await openTasks(page, householdId, "tab=manage&userId=all");
	const first = await prisma.assignedTask.findFirstOrThrow({ where: { householdId, schedulePosition: 0 } });
	const log = await prisma.pointLog.create({
		data: {
			householdId,
			userId: userIds.member,
			presetId,
			assignedTaskId: first.id,
			description: label,
			kind: "PRESET",
			duration: "QUICK",
			status: "PENDING",
			points,
		},
	});
	await openDashboard(page, householdId);
	await page.getByRole("region", { name: "Approvals" }).getByRole("button", { name: "Reject" }).click();
	await expect(page.getByText("No tasks awaiting approval.")).toBeVisible();

	await openTasks(page, householdId, "tab=manage&userId=all");
	await page.getByRole("button", { name: `Task details for ${label}` }).click();
	const editor = page.getByRole("dialog", { name: label });
	await editor.getByRole("radio", { name: /^Just / }).check();
	await expect(
		editor.getByText("This one has already been marked done, so its time can't change (even if that's undone).", {
			exact: false,
		}),
	).toBeVisible();
	// The recorded timing reads as text, and the turn can't be skipped.
	await expect(editor.getByRole("group", { name: "Due day" })).toHaveCount(0);
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toHaveAttribute("aria-disabled", "true");
	await expect(editor.getByRole("button", { name: /^Skip / })).toHaveCount(0);
	await editor.getByRole("radio", { name: `${USERS.approver.name} (you)` }).check();
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();
	expect(await prisma.assignedTask.findUnique({ where: { id: first.id } })).toMatchObject({
		assignedToId: userIds.approver,
		availableAt: first.availableAt,
		expiresAt: first.expiresAt,
	});
	expect(await prisma.taskOccurrenceAssigneeSnapshot.findUnique({ where: { logId: log.id } })).toMatchObject({
		assignedToId: userIds.member,
	});
});
