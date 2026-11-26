"use client";

import { type FormEvent, useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useTranslation } from "@/lib/i18nClient";
import type { defaultNotificationPreferences } from "@/lib/notificationPreferences";
import { type RecapPreferenceEdit, recapFrequencySchema } from "@/lib/taskRecaps";
import { getTimeZoneOptions } from "@/lib/timeZones";

type Preferences = Pick<
	typeof defaultNotificationPreferences,
	"recapFrequency" | "recapTime" | "recapDay" | "recapFollowOpen" | "recapTimeZone"
> & { timeZone: string };

const selectClass =
	"h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export const RecapPreferences = ({
	settings,
	disabled,
	save,
}: {
	settings: Preferences;
	disabled: boolean;
	save: (recap: RecapPreferenceEdit) => Promise<unknown>;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const [draft, setDraft] = useState<RecapPreferenceEdit>({});
	const frequency = draft.frequency ?? settings.recapFrequency;
	const time = draft.time ?? settings.recapTime;
	const recapDay = draft.day ?? settings.recapDay;
	const followOpen = draft.followOpen ?? settings.recapFollowOpen;
	const timeZone = draft.timeZone === undefined ? settings.recapTimeZone : draft.timeZone;
	const edit = <Field extends keyof RecapPreferenceEdit>(
		field: Field,
		value: RecapPreferenceEdit[Field],
		saved: RecapPreferenceEdit[Field],
	) => setDraft((current) => ({ ...current, [field]: value === saved ? undefined : value }));
	const weekdays = [
		[1, t("Monday")],
		[2, t("Tuesday")],
		[3, t("Wednesday")],
		[4, t("Thursday")],
		[5, t("Friday")],
		[6, t("Saturday")],
		[7, t("Sunday")],
	] as const;
	const updates: RecapPreferenceEdit = {};
	if (frequency !== settings.recapFrequency) updates.frequency = frequency;
	if (frequency !== "OFF") {
		if (time !== settings.recapTime) updates.time = time;
		if (frequency === "WEEKLY" && recapDay !== settings.recapDay) updates.day = recapDay;
		if (followOpen !== settings.recapFollowOpen) updates.followOpen = followOpen;
		if (timeZone !== settings.recapTimeZone) updates.timeZone = timeZone;
	}
	const hasUpdates = Object.keys(updates).length > 0;
	const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!hasUpdates) return;
		try {
			await save(updates);
			setDraft({});
		} catch {
			// The mutation displays the error. Keep the draft for another attempt.
		}
	};

	return (
		<form onSubmit={handleSubmit}>
			<fieldset className="space-y-2" disabled={disabled}>
				<legend className="text-sm font-medium">{t("Task recaps")}</legend>
				<div className="flex flex-wrap items-end gap-2">
					<label htmlFor={`${id}-frequency`} className="grid gap-1 text-sm">
						{t("Recap frequency")}
						<select
							id={`${id}-frequency`}
							className={selectClass}
							value={frequency}
							onChange={(event) =>
								edit("frequency", recapFrequencySchema.parse(event.target.value), settings.recapFrequency)
							}
						>
							<option value="OFF">{t("Off")}</option>
							<option value="DAILY">{t("Daily")}</option>
							<option value="WEEKLY">{t("Weekly")}</option>
						</select>
					</label>
					{frequency !== "OFF" && (
						<>
							{frequency === "WEEKLY" && (
								<label htmlFor={`${id}-day`} className="grid gap-1 text-sm">
									{t("Recap day")}
									<select
										id={`${id}-day`}
										className={selectClass}
										value={recapDay}
										onChange={(event) => edit("day", Number(event.target.value), settings.recapDay)}
									>
										{weekdays.map(([day, label]) => (
											<option key={day} value={day}>
												{label}
											</option>
										))}
									</select>
								</label>
							)}
							<label htmlFor={`${id}-time`} className="grid gap-1 text-sm">
								{t("Recap time")}
								<Input
									id={`${id}-time`}
									type="time"
									required
									value={time}
									onChange={(event) => edit("time", event.target.value, settings.recapTime)}
								/>
							</label>
							<label htmlFor={`${id}-zone`} className="grid min-w-0 max-w-full gap-1 text-sm">
								{t("Recap time zone")}
								<select
									id={`${id}-zone`}
									className={selectClass}
									value={timeZone ?? ""}
									onChange={(event) => edit("timeZone", event.target.value || null, settings.recapTimeZone)}
								>
									<option value="">{t("Household time ({{zone}})", { zone: settings.timeZone })}</option>
									{getTimeZoneOptions().map((zone) => (
										<option key={zone} value={zone}>
											{zone}
										</option>
									))}
								</select>
							</label>
						</>
					)}
				</div>
				{frequency !== "OFF" && (
					<label htmlFor={`${id}-open`} className="flex w-fit items-center gap-2 text-sm">
						<input
							id={`${id}-open`}
							type="checkbox"
							checked={followOpen}
							onChange={(event) => edit("followOpen", event.target.checked, settings.recapFollowOpen)}
						/>
						{t("Follow Open tasks")}
					</label>
				)}
				<Button type="submit" size="sm" disabled={!hasUpdates}>
					{t("Save recap preferences")}
				</Button>
			</fieldset>
		</form>
	);
};
