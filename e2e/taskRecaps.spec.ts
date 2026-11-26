import { expect, test } from "@playwright/test";
import { createHousehold, getPrisma } from "./support/db";
import { AUTH_STATE } from "./support/env";

test.use({ storageState: AUTH_STATE.member });

test("personal recap settings start Off and save the weekly day, time, zone and Open preference", async ({ page }) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const db = getPrisma();
	const { id: membershipId } = await db.householdMember.findUniqueOrThrow({
		where: { householdId_userId: { householdId, userId: userIds.member } },
	});
	const readPreference = () => db.notificationPreference.findUnique({ where: { membershipId } });

	await page.goto(`/${householdId}/settings`);
	const recaps = page.getByRole("group", { name: "Task recaps" });
	const frequency = recaps.getByLabel("Recap frequency");
	const time = recaps.getByLabel("Recap time", { exact: true });
	const day = recaps.getByLabel("Recap day");
	const zone = recaps.getByLabel("Recap time zone");
	const followOpen = recaps.getByLabel("Follow Open tasks");
	const save = recaps.getByRole("button", { name: "Save recap preferences" });

	await expect(frequency).toHaveValue("OFF");
	await expect(time).toHaveCount(0);
	await frequency.selectOption("DAILY");
	await expect(time).toHaveValue("20:00");
	await expect(day).toHaveCount(0);
	await frequency.selectOption("WEEKLY");
	await expect(zone.locator("option:checked")).toHaveText("Household time (Pacific/Auckland)");
	await day.selectOption({ label: "Friday" });
	await frequency.selectOption("DAILY");
	await expect(day).toHaveCount(0);
	await frequency.selectOption("WEEKLY");
	await expect(day).toHaveValue("5");
	await time.fill("18:45");
	await zone.selectOption("UTC");
	await followOpen.check();
	await save.click();
	await expect.poll(readPreference).toMatchObject({
		recapFrequency: "WEEKLY",
		recapDay: 5,
		recapTime: "18:45",
		recapTimeZone: "UTC",
		recapFollowOpen: true,
	});

	await page.reload();
	await expect(frequency).toHaveValue("WEEKLY");
	await expect(day).toHaveValue("5");
	await expect(time).toHaveValue("18:45");
	await expect(zone).toHaveValue("UTC");
	await expect(followOpen).toBeChecked();
	await frequency.selectOption("OFF");
	await save.click();
	await expect.poll(readPreference).toMatchObject({ recapFrequency: "OFF" });
});

test("saving Follow Open in an older settings tab preserves the other tab's saved time zone", async ({
	page,
	context,
}) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER" },
	]);
	const db = getPrisma();
	const { id: membershipId } = await db.householdMember.findUniqueOrThrow({
		where: { householdId_userId: { householdId, userId: userIds.member } },
	});
	await db.notificationPreference.create({ data: { membershipId, recapFrequency: "DAILY", recapTimeZone: "UTC" } });
	const readPreference = () => db.notificationPreference.findUniqueOrThrow({ where: { membershipId } });
	const url = `/${householdId}/settings`;
	const zoneField = (tab: typeof page) => tab.getByLabel("Recap time zone");
	const save = (tab: typeof page) => tab.getByRole("button", { name: "Save recap preferences" });
	const other = await context.newPage();
	await page.goto(url);
	await expect(zoneField(page)).toHaveValue("UTC");
	await page.getByLabel("Follow Open tasks").check();
	await other.goto(url);
	await expect(zoneField(other)).toHaveValue("UTC");
	await zoneField(other).selectOption("America/New_York");
	await save(other).click();
	await expect(save(other)).toBeDisabled();
	await expect.poll(readPreference).toMatchObject({ recapTimeZone: "America/New_York", recapFollowOpen: false });
	const { recapScheduleUpdatedAt } = await readPreference();
	await expect(zoneField(page)).toHaveValue("UTC");
	await save(page).click();
	await expect(zoneField(page)).toHaveValue("America/New_York");
	await expect(page.getByLabel("Follow Open tasks")).toBeChecked();
	await expect
		.poll(readPreference)
		.toMatchObject({ recapTimeZone: "America/New_York", recapFollowOpen: true, recapScheduleUpdatedAt });
});
