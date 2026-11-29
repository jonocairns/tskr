"use client";

import { useId, useState } from "react";
import { ChipRadioGroup } from "@/components/ui/ChipRadioGroup";
import { Input } from "@/components/ui/Input";
import { useTranslation } from "@/lib/i18nClient";
import { ANY_TIME, formatClockTime, getTimeOptions, type TimeDirection } from "@/lib/taskPickers";
import { cn } from "@/lib/utils";

const OTHER = "other";
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// One time picker with two looks: chips (the field's suggestions, then Other time…) or a compact select with the
// same list. On today's date, suggestions that have passed are hidden; a stored time outside the list is shown in
// time order. Other time… commits on blur or Enter.
export const TimeSelect = ({
	legend,
	value,
	onChange,
	suggestions,
	isToday = false,
	nowTime = "00:00",
	direction = "future",
	use12Hour = false,
	variant = "chips",
	describedBy,
	invalid,
	className,
}: {
	legend: string;
	value: string | null;
	onChange: (time: string) => void;
	suggestions: readonly string[];
	isToday?: boolean;
	nowTime?: string;
	direction?: TimeDirection;
	use12Hour?: boolean;
	variant?: "chips" | "compact";
	describedBy?: string;
	invalid?: boolean;
	className?: string;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const [otherOpen, setOtherOpen] = useState(false);
	const { options, hidPast } = getTimeOptions({ suggestions, value, isToday, nowTime, direction });
	const offersAnyTime = suggestions.includes(ANY_TIME);
	const labelFor = (time: string) =>
		offersAnyTime && time === ANY_TIME ? t("Any time") : formatClockTime(time, use12Hour);
	const hintId = `${id}-hint`;
	const hint = hidPast
		? direction === "future"
			? t("Earlier times today are hidden.")
			: t("Later times today are hidden.")
		: null;
	const description = [hint ? hintId : null, describedBy].filter(Boolean).join(" ") || undefined;
	const commit = (input: HTMLInputElement) => {
		if (!TIME_PATTERN.test(input.value)) return;
		setOtherOpen(false);
		onChange(input.value);
	};
	const otherInput = otherOpen ? (
		<label htmlFor={`${id}-other`} className="grid w-fit gap-1 text-sm">
			{t("Pick a time")}
			<Input
				id={`${id}-other`}
				type="time"
				className="min-h-11 sm:min-h-9"
				defaultValue={value && !(offersAnyTime && value === ANY_TIME) ? value : ""}
				onBlur={(event) => commit(event.currentTarget)}
				onKeyDown={(event) => {
					if (event.key !== "Enter") return;
					event.preventDefault();
					commit(event.currentTarget);
				}}
			/>
		</label>
	) : null;

	if (variant === "compact") {
		return (
			<div className={cn("grid gap-1", className)}>
				<select
					aria-label={legend}
					aria-describedby={description}
					aria-invalid={invalid || undefined}
					className="min-h-11 w-fit rounded-md border border-input bg-background px-2 text-sm sm:min-h-9"
					value={otherOpen ? OTHER : (value ?? "")}
					onChange={(event) => {
						if (event.target.value === OTHER) {
							setOtherOpen(true);
							return;
						}
						setOtherOpen(false);
						onChange(event.target.value);
					}}
				>
					{value ? null : <option value="" disabled />}
					{options.map((time) => (
						<option key={time} value={time}>
							{labelFor(time)}
						</option>
					))}
					<option value={OTHER}>{t("Other time…")}</option>
				</select>
				{otherInput}
				{hint ? (
					<p id={hintId} className="text-xs text-muted-foreground">
						{hint}
					</p>
				) : null}
			</div>
		);
	}

	return (
		<div className={cn("grid gap-2", className)}>
			<ChipRadioGroup
				legend={legend}
				value={otherOpen ? OTHER : value}
				describedBy={description}
				invalid={invalid}
				options={[
					...options.map((time) => ({ value: time, label: labelFor(time) })),
					{ value: OTHER, label: t("Other time…") },
				]}
				onChange={(next) => {
					if (next === OTHER) {
						setOtherOpen(true);
						return;
					}
					setOtherOpen(false);
					onChange(next);
				}}
			/>
			{otherInput}
			{hint ? (
				<p id={hintId} className="text-xs text-muted-foreground">
					{hint}
				</p>
			) : null}
		</div>
	);
};
