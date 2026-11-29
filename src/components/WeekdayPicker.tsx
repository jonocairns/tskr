"use client";

import { useId } from "react";
import { chipClassName, chipInputClassName } from "@/components/ui/ChipRadioGroup";
import { cn } from "@/lib/utils";

// 2024-01-01 was a Monday, so ISO weekday n falls on 2024-01-0n.
const weekdayName = (isoDay: number, style: "short" | "long") =>
	new Intl.DateTimeFormat("en-US", { weekday: style, timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, isoDay)));

// Seven radio chips on a seven-column grid, for a flexible reminder's day or the recap day. The visible short name is
// hidden from screen readers, which hear the full name instead.
export const WeekdayPicker = ({
	legend,
	value,
	onChange,
	describedBy,
}: {
	legend: string;
	value: number | null;
	onChange: (isoDay: number) => void;
	describedBy?: string;
}) => {
	const name = useId();
	return (
		<fieldset aria-describedby={describedBy} className="min-w-0">
			<legend className="sr-only">{legend}</legend>
			<div className="grid max-w-[380px] grid-cols-7 gap-1.5">
				{[1, 2, 3, 4, 5, 6, 7].map((day) => (
					<label key={day} className={cn(chipClassName, "justify-center rounded-lg px-0 sm:px-0")}>
						<input
							type="radio"
							className={chipInputClassName}
							name={name}
							value={day}
							checked={value === day}
							onChange={() => onChange(day)}
						/>
						<span aria-hidden="true">{weekdayName(day, "short")}</span>
						<span className="sr-only">{weekdayName(day, "long")}</span>
					</label>
				))}
			</div>
		</fieldset>
	);
};
