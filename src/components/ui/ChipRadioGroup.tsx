"use client";

import type { ReactNode } from "react";
import { useId } from "react";
import { useTranslation } from "@/lib/i18nClient";
import { cn } from "@/lib/utils";

export type ChipOption = {
	value: string;
	label: ReactNode;
	// Plain text for screen-reader descriptions when the label is not a string.
	text?: string;
	sublabel?: ReactNode;
	// Unavailable options use the native `disabled` attribute, so arrow keys skip them.
	disabled?: boolean;
	reason?: string;
	// Some disabled chips keep their plain label and give the reason only in the group's description.
	reasonHidden?: boolean;
};

// The native input covers its chip, invisibly, so a tap anywhere on the chip lands on the radio itself.
export const chipInputClassName =
	"absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-[inherit] opacity-0 disabled:cursor-not-allowed";

export const chipClassName = cn(
	"relative inline-flex min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-input px-3.5 text-sm sm:min-h-9 sm:px-3 sm:text-[13px]",
	"has-[:checked]:border-foreground has-[:checked]:bg-foreground has-[:checked]:text-background",
	"has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foreground",
	"has-[:disabled]:cursor-not-allowed has-[:disabled]:border-dashed has-[:disabled]:text-muted-foreground",
	"has-[[aria-invalid=true]:checked]:border-destructive",
);

// Focuses a radio group's checked option, or its first available one.
export const focusRadioGroup = (container: Element | null) => {
	const inputs = container ? [...container.querySelectorAll<HTMLInputElement>("input[type=radio]")] : [];
	(inputs.find((input) => input.checked) ?? inputs.find((input) => !input.disabled))?.focus();
};

const optionText = (option: ChipOption) =>
	option.text ?? (typeof option.label === "string" ? option.label : option.value);

// Native radio inputs in a fieldset: arrow keys move between options and Tab leaves the group.
export const ChipRadioGroup = ({
	legend,
	legendHidden = true,
	name,
	value,
	options,
	onChange,
	describedBy,
	invalid = false,
	className,
	chipClassName: extraChipClassName,
	disabled = false,
}: {
	legend: string;
	legendHidden?: boolean;
	name?: string;
	value: string | null;
	options: ChipOption[];
	onChange: (value: string) => void;
	describedBy?: string;
	invalid?: boolean;
	className?: string;
	chipClassName?: string;
	disabled?: boolean;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const groupName = name ?? id;
	const unavailable = options.filter((option) => option.disabled && option.reason);
	const unavailableId = unavailable.length ? `${id}-unavailable` : undefined;
	const description = [unavailableId, describedBy].filter(Boolean).join(" ") || undefined;
	return (
		<fieldset aria-describedby={description} disabled={disabled} className="min-w-0">
			<legend className={legendHidden ? "sr-only" : "mb-2 text-sm"}>{legend}</legend>
			{unavailableId ? (
				<p id={unavailableId} className="sr-only">
					{t("Unavailable: {{options}}", {
						options: unavailable.map((option) => `${optionText(option)}, ${option.reason}`).join("; "),
					})}
				</p>
			) : null}
			<div className={cn("flex flex-wrap gap-1.5", className)}>
				{options.map((option) => (
					<label key={option.value} className={cn(chipClassName, extraChipClassName)}>
						<input
							type="radio"
							className={chipInputClassName}
							name={groupName}
							value={option.value}
							checked={value === option.value}
							disabled={option.disabled}
							aria-invalid={invalid || undefined}
							onChange={() => onChange(option.value)}
						/>
						{option.label}
						{option.sublabel ? <small className="text-xs opacity-70">{option.sublabel}</small> : null}
						{option.disabled && option.reason && !option.reasonHidden ? (
							<small className="text-xs">· {option.reason}</small>
						) : null}
					</label>
				))}
			</div>
		</fieldset>
	);
};
