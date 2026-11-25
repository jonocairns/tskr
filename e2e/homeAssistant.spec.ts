import { createHash, randomBytes } from "node:crypto";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { openTasks } from "./support/dashboard";
import { createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE, BASE_URL, USERS } from "./support/env";

test.use({ storageState: AUTH_STATE.approver });

const eventEndpoint = "/api/integrations/home-assistant/events";

const sendEvent = (request: APIRequestContext, credential: string, eventId: string, extra = {}) =>
	request.post(eventEndpoint, {
		headers: { Authorization: `Bearer ${credential}` },
		data: { eventId, ...extra },
	});

const configure = async (page: Page, householdId: string, task: string, assignee?: string) => {
	await page.goto(`/${householdId}/household`);
	const card = page.getByRole("region", { name: "Home Assistant" });
	await card.getByRole("combobox", { name: "Shared task" }).click();
	await page.getByRole("option", { name: task, exact: true }).click();
	if (assignee) {
		await card.getByRole("combobox", { name: "Assignee" }).click();
		await page.getByRole("option", { name: assignee, exact: true }).click();
	}
	await card.getByRole("button", { name: "Create integration" }).click();
	const credentialField = card.getByRole("textbox", { name: "Home Assistant credential" });
	await expect(credentialField).toBeVisible();
	const credential = await credentialField.inputValue();
	await card.getByRole("button", { name: "Done", exact: true }).click();
	await expect(credentialField).toHaveCount(0);
	return { card, credential };
};

test("deduplicates a washer cycle, credits the completer, and revokes the credential", async ({
	page,
	browser,
	request,
}) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const label = "Empty the washer";
	const { presetId, points } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label,
		bucket: "QUICK",
	});
	const { card, credential } = await configure(page, householdId, label);
	const db = getPrisma();
	const integration = await db.homeAssistantIntegration.findFirstOrThrow({ where: { householdId } });
	expect(integration.credentialDigest).toEqual(createHash("sha256").update(credential).digest("hex"));
	expect((await request.post(eventEndpoint, { data: { eventId: "washer:1" } })).status()).toBe(401);
	const unknownCredential = `tskr_ha_${randomBytes(32).toString("base64url")}`;
	expect((await sendEvent(request, unknownCredential, "x".repeat(5_000))).status()).toBe(401);
	expect((await sendEvent(request, credential, "x".repeat(5_000))).status()).toBe(413);

	const memberPage = await browser.newPage({ baseURL: BASE_URL, storageState: AUTH_STATE.member });
	await memberPage.goto(`/${householdId}/household`);
	await expect(memberPage.getByRole("region", { name: "Home Assistant" })).toHaveCount(0);
	await openTasks(memberPage, householdId);
	const complete = memberPage.getByRole("button", { name: `Complete ${label}` });
	await expect(complete).toHaveCount(0);

	const deliveries = await Promise.all([
		sendEvent(request, credential, "washer:1"),
		sendEvent(request, credential, "washer:1"),
	]);
	expect(deliveries.map((delivery) => delivery.status()).sort()).toEqual([200, 201]);
	const created = await deliveries.find((delivery) => delivery.status() === 201)?.json();
	const replayed = await deliveries.find((delivery) => delivery.status() === 200)?.json();
	expect(replayed).toEqual({ taskId: created.taskId, replayed: true });
	expect(created.replayed).toBe(false);
	await expect(memberPage.getByRole("heading", { name: "Open", exact: true })).toBeVisible();
	await expect(complete).toHaveCount(1);
	await complete.click();
	await expect(complete).toHaveCount(0);
	await memberPage.getByRole("link", { name: "Done", exact: true }).click();
	const done = memberPage.getByRole("listitem").filter({ hasText: label });
	await expect(done).toContainText(`Completed by ${USERS.member.name}`);
	await expect(done).toContainText(`${points} pts`);
	const log = await db.pointLog.findFirstOrThrow({ where: { assignedTaskId: created.taskId } });
	expect(log).toMatchObject({ householdId, userId: userIds.member, points, status: "APPROVED" });

	const completedReplay = await sendEvent(request, credential, "washer:1");
	expect(completedReplay.status()).toBe(200);
	expect(await completedReplay.json()).toEqual({ taskId: created.taskId, replayed: true });
	const nextCycle = await sendEvent(request, credential, "washer:2");
	expect(nextCycle.status()).toBe(201);
	const nextTask = await nextCycle.json();
	expect(nextTask.taskId).not.toBe(created.taskId);
	await memberPage.getByRole("link", { name: "To do", exact: true }).click();
	await expect(complete).toHaveCount(1);
	expect(await db.assignedTask.count({ where: { householdId, presetId, assignedToId: null } })).toBe(2);

	await page.reload();
	await expect(card.getByRole("textbox", { name: "Home Assistant credential" })).toHaveCount(0);
	await card.getByRole("button", { name: "Revoke" }).click();
	const revoke = page.getByRole("alertdialog", { name: "Revoke Home Assistant access?" });
	await revoke.getByRole("button", { name: "Revoke" }).click();
	await expect(card.getByRole("button", { name: "Revoke" })).toHaveCount(0);
	expect((await sendEvent(request, credential, "washer:1")).status()).toBe(401);
	expect((await sendEvent(request, credential, "washer:3")).status()).toBe(401);
	expect(await db.assignedTask.count({ where: { householdId } })).toBe(2);
	await memberPage.close();
});

test("checks current integration access and hides an item that becomes personal", async ({
	page,
	request,
	browser,
}) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const label = "Unload the dishwasher";
	const { presetId } = await createPreset({ householdId, createdById: userIds.approver, label, bucket: "QUICK" });
	const { credential } = await configure(page, householdId, label, USERS.member.name);
	const db = getPrisma();
	const issuer = { householdId_userId: { householdId, userId: userIds.approver } };
	const assignee = { householdId_userId: { householdId, userId: userIds.member } };

	const privateLabel = "Private dishwasher task";
	await db.householdMember.update({ where: assignee, data: { role: "APPROVER" } });
	await db.presetTask.update({ where: { id: presetId }, data: { isShared: false, label: privateLabel } });
	const otherApprover = await browser.newPage({ baseURL: BASE_URL, storageState: AUTH_STATE.member });
	try {
		await otherApprover.goto(`/${householdId}/household`);
		const card = otherApprover.getByRole("region", { name: "Home Assistant" });
		await expect(card.getByText("Task unavailable", { exact: true })).toBeVisible();
		await expect(card.getByText(privateLabel, { exact: true })).toHaveCount(0);
		await expect(card.getByRole("button", { name: "Revoke" })).toBeVisible();
		const listing = await otherApprover.request.get("/api/trpc/homeAssistant.list", {
			params: { input: JSON.stringify({ json: { householdId } }) },
		});
		expect(listing.status()).toBe(200);
		expect(await listing.text()).not.toContain(privateLabel);
		expect((await sendEvent(request, credential, "dishwasher:1")).status()).toBe(409);
	} finally {
		await otherApprover.close();
	}
	await db.presetTask.update({ where: { id: presetId }, data: { isShared: true, label } });
	await db.householdMember.update({ where: assignee, data: { role: "DOER" } });

	const scopedAttempt = await sendEvent(request, credential, "dishwasher:1", {
		householdId: "other",
		assignedToId: null,
	});
	expect(scopedAttempt.status()).toBe(400);
	const delivery = await sendEvent(request, credential, "dishwasher:1");
	expect(delivery.status()).toBe(201);
	const { taskId } = await delivery.json();
	expect(await db.assignedTask.findUnique({ where: { id: taskId } })).toMatchObject({
		householdId,
		presetId,
		assignedToId: userIds.member,
		assignedById: userIds.approver,
	});

	await db.householdMember.update({ where: issuer, data: { role: "DOER" } });
	expect((await sendEvent(request, credential, "dishwasher:1")).status()).toBe(403);
	expect((await sendEvent(request, credential, "dishwasher:2")).status()).toBe(403);
	await db.householdMember.update({ where: issuer, data: { role: "APPROVER" } });

	await db.presetTask.update({ where: { id: presetId }, data: { archivedAt: new Date() } });
	expect((await sendEvent(request, credential, "dishwasher:2")).status()).toBe(409);
	const archivedReplay = await sendEvent(request, credential, "dishwasher:1");
	expect(archivedReplay.status()).toBe(200);
	expect(await archivedReplay.json()).toEqual({ taskId, replayed: true });
	await db.presetTask.update({ where: { id: presetId }, data: { archivedAt: null } });

	await db.householdMember.delete({ where: assignee });
	expect((await sendEvent(request, credential, "dishwasher:2")).status()).toBe(409);
	await db.householdMember.create({ data: { householdId, userId: userIds.member, role: "DOER" } });
	expect((await sendEvent(request, credential, "dishwasher:2")).status()).toBe(409);

	await db.householdMember.delete({ where: issuer });
	await db.householdMember.create({ data: { householdId, userId: userIds.approver, role: "APPROVER" } });
	expect((await sendEvent(request, credential, "dishwasher:1")).status()).toBe(403);
	expect(await db.assignedTask.count({ where: { householdId } })).toBe(1);
});
