"use client";

import { Temporal } from "@js-temporal/polyfill";
import { useId, useState } from "react";
import { type ChipOption, ChipRadioGroup } from "@/components/ui/ChipRadioGroup";
import { Input } from "@/components/ui/Input";
import { type DateFormat, formatReadableDate } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import { formatPlainDate, getDayOptions, type TimeDirection } from "@/lib/taskPickers";

const NONE = "none";
const OTHER = "other";

const toUtcDate = (date: string) => {
	const { year, month, day } = Temporal.PlainDate.from(date);
	return new Date(Date.UTC(year, month - 1, day));
};

// A short chip label: "Thu 3" within the coming week, the full date further out.
export const formatDayChip = (date: string, today: string, dateFormat: DateFormat) => {
	const days = Math.abs(Temporal.PlainDate.from(today).until(Temporal.PlainDate.from(date)).days);
	if (days < 7) return `${formatPlainDate(date, { weekday: "short" })} ${Temporal.PlainDate.from(date).day}`;
	return formatReadableDate(toUtcDate(date), {
		timeZone: "UTC",
		dateFormat,
		includeYear: Temporal.PlainDate.from(date).year !== Temporal.PlainDate.from(today).year,
	});
};

// Radio chips for a day: No date (where allowed), Today, Tomorrow and the rest of the week, then Other date….
export const DayPicker = ({
	legend,
	value,
	onChange,
	today,
	start,
	dateFormat,
	direction = "future",
	allowNone = false,
	noneDisabledReason,
	markers = {},
	getDisabledReason,
	describedBy,
	invalid,
}: {
	legend: string;
	value: string | null;
	onChange: (date: string | null) => void;
	today: string;
	start?: string;
	dateFormat: DateFormat;
	direction?: TimeDirection;
	allowNone?: boolean;
	noneDisabledReason?: string;
	// Extra words for a day's chip, such as "planned".
	markers?: Record<string, string>;
	getDisabledReason?: (date: string) => string | null;
	describedBy?: string;
	invalid?: boolean;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const [otherOpen, setOtherOpen] = useState(false);
	const days = getDayOptions({ today, start, value, direction });
	const weekday = (date: string) => formatPlainDate(date, { weekday: "short" });
	const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" · ") || undefined;
	const options: ChipOption[] = [
		...(allowNone
			? [
					{
						value: NONE,
						label: t("No date"),
						disabled: Boolean(noneDisabledReason),
						reason: noneDisabledReason,
						reasonHidden: true,
					},
				]
			: []),
		...days.map(({ date, relative }): ChipOption => {
			const reason = getDisabledReason?.(date) ?? undefined;
			const label =
				relative === "today"
					? t("Today")
					: relative === "tomorrow"
						? t("Tomorrow")
						: relative === "yesterday"
							? t("Yesterday")
							: formatDayChip(date, today, dateFormat);
			return {
				value: date,
				label,
				sublabel: join(relative ? weekday(date) : undefined, markers[date]),
				disabled: Boolean(reason),
				reason,
			};
		}),
		{ value: OTHER, label: t("Other date…") },
	];
	const selected = otherOpen ? OTHER : (value ?? (allowNone ? NONE : null));
	return (
		<div className="grid gap-2">
			<ChipRadioGroup
				legend={legend}
				value={selected}
				options={options}
				describedBy={describedBy}
				invalid={invalid}
				onChange={(next) => {
					if (next === OTHER) {
						setOtherOpen(true);
						return;
					}
					setOtherOpen(false);
					onChange(next === NONE ? null : next);
				}}
			/>
			{otherOpen ? (
				<label htmlFor={`${id}-other`} className="grid w-fit gap-1 text-sm">
					{t("Pick a date")}
					<Input
						id={`${id}-other`}
						type="date"
						className="min-h-11 sm:min-h-9"
						defaultValue={value ?? ""}
						min={direction === "future" ? today : undefined}
						max={direction === "past" ? today : undefined}
						onChange={(event) => {
							const next = event.target.value;
							// A year still being typed is a complete but unusable value.
							if (!/^\d{4}-\d{2}-\d{2}$/.test(next) || Number(next.slice(0, 4)) < 1970) return;
							if (getDisabledReason?.(next)) return;
							setOtherOpen(false);
							onChange(next);
						}}
					/>
				</label>
			) : null}
		</div>
	);
};
