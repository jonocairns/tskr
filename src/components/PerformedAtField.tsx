"use client";

import { useCallback, useId, useState } from "react";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useTranslation } from "@/lib/i18nClient";
import { getPerformedAtOptions, performedAtSchema } from "@/lib/taskPerformedAt";
import { getTimeZoneCity } from "@/lib/timeZones";

const emptyValue = { local: "", offset: "" };

export const usePerformedAtInput = (timeZone: string) => {
	const [value, setValue] = useState(emptyValue);
	const reset = useCallback(() => setValue(emptyValue), []);
	const now = new Date();
	const options = getPerformedAtOptions(value.local, timeZone).map((option) => ({
		...option,
		isPast: option.at < now && performedAtSchema.safeParse(option.at).success,
	}));
	const selected = options.length === 1 ? options[0] : options.find(({ offset }) => offset === value.offset);
	return {
		performedAt: selected?.isPast ? selected.at : null,
		reset,
		fieldProps: { timeZone, value, options, onChange: setValue },
	};
};

type Props = ReturnType<typeof usePerformedAtInput>["fieldProps"] & { disabled: boolean };

export const PerformedAtField = ({ timeZone, value, options, onChange, disabled }: Props) => {
	const { t } = useTranslation();
	const id = useId();
	const invalid = Boolean(value.local && !options.some(({ isPast }) => isPast));
	return (
		<div className="space-y-1.5">
			<Label htmlFor={id}>{t("When did you do it?")}</Label>{" "}
			<span className="text-sm text-muted-foreground">{t("({{city}} time)", { city: getTimeZoneCity(timeZone) })}</span>
			<Input
				id={id}
				// Wall-clock bounds would reject past instants during a fall-back fold.
				type="datetime-local"
				value={value.local}
				onChange={(event) => onChange({ local: event.target.value, offset: "" })}
				disabled={disabled}
				required
				aria-invalid={invalid}
				aria-describedby={invalid ? `${id}-error` : undefined}
			/>
			{options.length > 1 ? (
				<>
					<Label htmlFor={`${id}-occurrence`}>{t("This time occurs twice. Which one did you mean?")}</Label>
					<select
						id={`${id}-occurrence`}
						className="block h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
						disabled={disabled}
						required
						value={value.offset}
						onChange={(event) => onChange({ ...value, offset: event.target.value })}
					>
						<option value="" disabled>
							{t("Choose a time")}
						</option>
						{options.map(({ offset, isPast }, index) => (
							<option key={offset} value={offset} disabled={!isPast}>
								{index === 0
									? t("First time (UTC{{offset}})", { offset })
									: t("Second time (UTC{{offset}})", { offset })}
							</option>
						))}
					</select>
				</>
			) : null}
			{invalid ? (
				<p id={`${id}-error`} className="text-sm text-destructive">
					{t("Choose a valid time in the past.")}
				</p>
			) : null}
		</div>
	);
};
