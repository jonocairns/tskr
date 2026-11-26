import { expect, test } from "@playwright/test";
import { getTaskReminderLogicalKey, TASK_REMINDER_KIND } from "../src/lib/taskReminders";
import { buildRemindedTasksHref } from "../src/lib/tasks/href";
import { openTasks } from "./support/dashboard";
import { createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE } from "./support/env";

test.use({ storageState: AUTH_STATE.member });

test("personal preferences and a grouped reminder lead to the exact completion controls", async ({ page, browser }) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER", requiresApproval: true },
	]);
	const db = getPrisma();
	const { id: membershipId } = await db.householdMember.findUniqueOrThrow({
		where: { householdId_userId: { householdId, userId: userIds.member } },
	});

	await page.goto(`/${householdId}/settings`);
	const taskReminders = page.getByRole("switch", { name: "Task reminders" });
	const householdActivity = page.getByRole("switch", { name: "Household activity" });
	await expect(taskReminders).not.toBeChecked();
	await expect(householdActivity).toBeChecked();
	await taskReminders.click();
	await expect(taskReminders).toBeChecked();
	await householdActivity.click();
	await expect(householdActivity).not.toBeChecked();
	const quietHours = page.getByRole("group", { name: "Quiet hours" });
	await expect(quietHours).toContainText("Pacific/Auckland");
	await quietHours.getByLabel("From").fill("22:00");
	await quietHours.getByLabel("Until").fill("06:00");
	await quietHours.getByRole("button", { name: "Save quiet hours" }).click();
	await expect
		.poll(() => db.notificationPreference.findUnique({ where: { membershipId } }))
		.toMatchObject({
			taskReminders: true,
			householdActivity: false,
			quietFrom: "22:00",
			quietUntil: "06:00",
		});

	const createTask = async (label: string, assignedToId: string | null) => {
		const { presetId } = await createPreset({ householdId, createdById: userIds.approver, label, bucket: "QUICK" });
		return db.assignedTask.create({
			data: {
				householdId,
				presetId,
				assignedToId,
				assignedById: userIds.approver,
				cadenceTarget: 1,
				cadenceIntervalMinutes: 10080,
			},
		});
	};
	const bins = await createTask("Put out the bins", userIds.member);
	const recycling = await createTask("Put out the recycling", null);
	await createTask("Wash the car", userIds.member);
	const delivery = await db.scheduledPushDelivery.create({
		data: {
			membershipId,
			kind: TASK_REMINDER_KIND,
			scheduledAt: new Date(),
			status: "SENT",
			items: {
				create: [bins, recycling].map((task) => ({
					membershipId,
					kind: TASK_REMINDER_KIND,
					taskId: task.id,
					logicalKey: getTaskReminderLogicalKey(task, null),
				})),
			},
		},
	});
	const href = buildRemindedTasksHref(householdId, userIds.member, delivery.id);
	const recyclingBit = 1 << [bins.id, recycling.id].sort().indexOf(recycling.id);
	const retryHref = buildRemindedTasksHref(
		householdId,
		userIds.member,
		delivery.id,
		Buffer.from([recyclingBit]).toString("base64url"),
	);
	const group = page.getByRole("region", { name: "Reminded tasks" });
	await openTasks(page, householdId, retryHref.split("?")[1]);
	await expect(group.getByRole("button", { name: "Complete Put out the recycling" })).toBeVisible();
	await expect(group.getByRole("button", { name: "Complete Put out the bins" })).toHaveCount(0);

	await openTasks(page, householdId, href.split("?")[1]);
	await expect(group.getByRole("button", { name: "Complete Put out the bins" })).toBeVisible();
	await expect(group.getByRole("button", { name: "Complete Put out the recycling" })).toBeVisible();
	await expect(group.getByText("Wash the car")).toHaveCount(0);

	await group.getByRole("button", { name: "Complete Put out the bins" }).click();
	await expect(group.getByRole("button", { name: "Complete Put out the bins" })).toHaveCount(0);
	await expect(group.getByRole("button", { name: "Complete Put out the recycling" })).toBeVisible();
	await expect
		.poll(() => db.pointLog.findFirst({ where: { assignedTaskId: bins.id } }))
		.toMatchObject({
			userId: userIds.member,
			status: "PENDING",
		});

	const approver = await browser.newContext({ storageState: AUTH_STATE.approver });
	try {
		const other = await approver.newPage();
		await other.goto(retryHref);
		await expect(other.getByRole("region", { name: "Reminded tasks" })).toHaveCount(0);
	} finally {
		await approver.close();
	}

	const anonymous = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	try {
		const signIn = await anonymous.newPage();
		await signIn.goto(retryHref);
		await expect(signIn.getByRole("button", { name: "Sign in with email" })).toBeVisible();
		expect(new URL(signIn.url()).searchParams.get("reminderReturn")).toBe(retryHref);
	} finally {
		await anonymous.close();
	}
});
