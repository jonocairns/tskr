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
	const editor = page.getByRole("dialog", { name: "Put the bins out" });
	await details.click();
	// Focus starts on the sheet's heading.
	await expect(editor.getByRole("heading", { name: "Put the bins out" })).toBeFocused();
	// Picking a repeat from a one-off's Repeat chips opens the repeat editor with that interval.
	await editor.getByRole("radio", { name: "Every week" }).click();
	await expect(editor.getByLabel("Repeats")).toHaveValue("10080");
	await expect(editor.getByLabel("Show on To do")).toBeHidden();
	await editor.getByText("More timing", { exact: true }).click();
	await editor.getByLabel("Show on To do").fill(`${tuesday}T18:00`);
	await editor.getByLabel("By", { exact: true }).fill(`${wednesday}T07:00`);
	await editor.getByLabel("Remind me").selectOption("DEADLINE");
	await editor.getByLabel("Minutes before deadline").fill("660");
	await editor.getByRole("combobox", { name: "Remind", exact: true }).selectOption({ label: "Avery Approver" });
	// The summary follows the form without a separate preview step.
	await expect(editor).toContainText("Next occurrence");
	await expect(editor).toContainText(/Due .*07:00/);
	await expect(editor).toContainText(/Reminds Avery Approver .*20:00/);
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();
	await expect(details).toBeFocused();
	await expect(page.getByRole("row").filter({ hasText: "Put the bins out" })).toContainText("Calendar schedule");

	const occurrences = () =>
		getPrisma().assignedTask.findMany({
			where: { householdId, occurrenceScheduleId: { not: null } },
			orderBy: { schedulePosition: "asc" },
		});
	const [first, following] = await occurrences();
	// Manage opens All upcoming; the scope switch moves to the single turn.
	await details.click();
	await expect(editor.getByRole("radio", { name: "All upcoming" })).toBeChecked();
	await editor.getByRole("radio", { name: /^Just / }).check();
	await expect(editor.getByRole("group", { name: "Due day" }).getByRole("radio", { checked: true })).toHaveValue(
		wednesday.toString(),
	);
	await expect(editor.getByRole("group", { name: "Due time" }).getByRole("radio", { checked: true })).toHaveValue(
		"07:00",
	);
	await editor.locator(`input[type=radio][value="${thursday}"]`).check();
	await expect(editor).toContainText(new RegExp(`Due on \\D*${thursday.day}\\b`));
	// The series reminder still goes to the chosen member, who is the signed-in approver.
	await expect(editor).toContainText(/Reminds you .*20:00/);
	// The turn's Skip waits until the edit is saved or cancelled.
	await expect(editor.getByRole("button", { name: /^Skip / })).toHaveAttribute("aria-disabled", "true");
	await editor.getByRole("button", { name: "Save", exact: true }).click();
	await expect(editor).toBeHidden();

	const [moved, unchanged] = await occurrences();
	expect(moved.id).toBe(first.id);
	expect(moved.schedulePosition).toBe(first.schedulePosition);
	expect(moved.dueAt?.getTime()).toBe(
		Temporal.ZonedDateTime.from(`${thursday}T07:00[Pacific/Auckland]`).epochMilliseconds,
	);
	expect(moved.availableAt).toEqual(first.availableAt);
	expect(unchanged).toMatchObject({ id: following.id, dueAt: following.dueAt });

	// Leaving with unsaved edits asks first, and Keep editing keeps the draft.
	await details.click();
	await editor.getByRole("radio", { name: /^Just / }).check();
	await editor.getByRole("radio", { name: "Open", exact: true }).check();
	await page.keyboard.press("Escape");
	const discard = page.getByRole("alertdialog", { name: "Discard your changes?" });
	await expect(discard.getByRole("button", { name: "Keep editing" })).toBeFocused();
	await discard.getByRole("button", { name: "Keep editing" }).click();
	await expect(editor.getByRole("radio", { name: "Open", exact: true })).toBeChecked();
	await editor.getByRole("button", { name: "Close" }).click();
	await discard.getByRole("button", { name: "Discard" }).click();
	await expect(editor).toBeHidden();

	await details.click();
	await editor.getByRole("radio", { name: /^Just / }).check();
	await editor.getByRole("button", { name: /^Skip / }).click();
	await expect(editor.getByRole("button", { name: "Keep it" })).toBeFocused();
	await editor.getByRole("button", { name: "Skip it" }).click();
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
	const editor = page.getByRole("dialog", { name: "Water the garden" });
	const show = editor.getByLabel("Show on To do");
	await details.click();
	await editor.getByRole("radio", { name: "Every week" }).click();
	await expect(editor.getByText("Add at least one of By, At or Show on To do.")).toBeVisible();
	await editor.getByLabel("By", { exact: true }).fill(`${nextWeek}T07:00`);
	await expect(editor).toContainText("Next occurrence");
	await editor.getByRole("button", { name: "Save", exact: true }).click();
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

	const version = () => getPrisma().taskScheduleVersion.findMany({ where: { schedule: { source: { householdId } } } });
	const [savedVersion] = await version();
	const by = editor.getByLabel("By", { exact: true });
	const saveTiming = async () => {
		const request = page.waitForRequest((candidate) => candidate.url().includes("assignedTasks.saveTiming"));
		await editor.getByRole("button", { name: "Save", exact: true }).click();
		const body = (await request).postData() ?? "";
		await expect(editor).toBeHidden();
		return body;
	};
	const opening = `"show":"${nextWeek}T00:00"`;
	const justThisOne = editor.getByRole("radio", { name: /^Just / });

	// The stored midnight opening is the default, so it stays out of the way for the series and the occurrence.
	await details.click();
	await expect(editor.getByRole("radio", { name: "All upcoming" })).toBeChecked();
	await expect(by).toHaveValue(`${nextWeek}T07:00`);
	await expect(show).toBeHidden();
	await justThisOne.check();
	await expect(editor.getByText(/^Shows on \w{3}\s.*, as planned\.$/)).toBeVisible();
	// With nothing changed there is nothing to save.
	await expect(editor.getByRole("status").filter({ hasText: "No changes" })).toBeVisible();
	await expect(editor.getByRole("button", { name: "Save", exact: true })).toHaveAttribute("aria-disabled", "true");

	// A reminder-only save resubmits the stored opening and does not mark the occurrence as moved.
	await editor.getByLabel("Remind me").selectOption("OFF");
	expect(await saveTiming()).toContain(opening);
	expect(await occurrence()).toMatchObject({
		id: saved.id,
		availableAt: saved.availableAt,
		dueAt: saved.dueAt,
		expiresAt: saved.expiresAt,
		occurrenceOverridden: false,
	});

	// A reminder-only series save keeps its one schedule version.
	await details.click();
	await editor.getByText("More timing", { exact: true }).click();
	await expect(show).toHaveValue("");
	await expect(editor.getByText("Shows from midnight on the day of its At or By time.")).toBeVisible();
	await editor.getByLabel("Remind me").selectOption("DEADLINE");
	await editor.getByRole("combobox", { name: "Remind", exact: true }).selectOption({ label: "Avery Approver" });
	expect(await saveTiming()).toContain(opening);
	expect(await version()).toEqual([savedVersion]);
	expect(savedVersion).toMatchObject({ opensLocal: `${nextWeek}T00:00`, dueLocal: `${nextWeek}T07:00` });

	// A later deadline leaves the occurrence's opening and cutoff where they were, so open work stays on To do.
	const later = nextWeek.add({ days: 1 });
	await details.click();
	await justThisOne.check();
	await editor.locator(`input[type=radio][value="${later}"]`).check();
	await editor.getByRole("group", { name: "Due time" }).getByRole("radio", { name: "09:00" }).check();
	await expect(editor).toContainText(new RegExp(`Due on \\D*${later.day}\\b`));
	expect(await saveTiming()).toContain(opening);
	expect(await occurrence()).toMatchObject({
		id: saved.id,
		availableAt: saved.availableAt,
		expiresAt: saved.expiresAt,
		occurrenceOverridden: true,
	});
	expect((await occurrence()).dueAt?.getTime()).toBe(
		Temporal.ZonedDateTime.from(`${later}T09:00[Pacific/Auckland]`).epochMilliseconds,
	);
});
