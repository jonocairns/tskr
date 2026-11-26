"use client";

import { useId } from "react";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useTranslation } from "@/lib/i18nClient";
import { parsePerformedAtInput } from "@/lib/taskPerformedAt";
import { toTaskLocal } from "@/lib/taskTiming";
import { getTimeZoneCity } from "@/lib/timeZones";

export const PerformedAtField = ({
	timeZone,
	value,
	onChange,
	disabled,
}: {
	timeZone: string;
	value: string;
	onChange: (value: string) => void;
	disabled: boolean;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const invalid = Boolean(value && !parsePerformedAtInput(value, timeZone));
	return (
		<div className="space-y-1.5">
			<Label htmlFor={id}>{t("When did you do it?")}</Label>{" "}
			<span className="text-sm text-muted-foreground">{t("({{city}} time)", { city: getTimeZoneCity(timeZone) })}</span>
			<Input
				id={id}
				type="datetime-local"
				min={toTaskLocal(new Date(0), timeZone)}
				max={toTaskLocal(new Date(), timeZone)}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				disabled={disabled}
				required
				aria-invalid={invalid}
				aria-describedby={invalid ? `${id}-error` : undefined}
			/>
			{invalid ? (
				<p id={`${id}-error`} className="text-sm text-destructive">
					{t("Choose a valid time in the past.")}
				</p>
			) : null}
		</div>
	);
};
