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
	save: (recap: RecapPreferenceEdit) => void;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const [frequency, setFrequency] = useState(settings.recapFrequency);
	const weekdays = [
		[1, t("Monday")],
		[2, t("Tuesday")],
		[3, t("Wednesday")],
		[4, t("Thursday")],
		[5, t("Friday")],
		[6, t("Saturday")],
		[7, t("Sunday")],
	] as const;
	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		save(
			frequency === "OFF"
				? { frequency }
				: {
						frequency,
						time: String(form.get("time")),
						day: frequency === "WEEKLY" ? Number(form.get("day")) : undefined,
						followOpen: form.has("followOpen"),
						timeZone: String(form.get("zone")) || null,
					},
		);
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
							onChange={(event) => setFrequency(recapFrequencySchema.parse(event.target.value))}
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
									<select id={`${id}-day`} name="day" className={selectClass} defaultValue={settings.recapDay}>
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
								<Input id={`${id}-time`} name="time" type="time" required defaultValue={settings.recapTime} />
							</label>
							<label htmlFor={`${id}-zone`} className="grid min-w-0 max-w-full gap-1 text-sm">
								{t("Recap time zone")}
								<select
									id={`${id}-zone`}
									name="zone"
									className={selectClass}
									defaultValue={settings.recapTimeZone ?? ""}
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
						<input id={`${id}-open`} type="checkbox" name="followOpen" defaultChecked={settings.recapFollowOpen} />
						{t("Follow Open tasks")}
					</label>
				)}
				<Button type="submit" size="sm">
					{t("Save recap preferences")}
				</Button>
			</fieldset>
		</form>
	);
};
