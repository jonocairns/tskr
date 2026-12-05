"use client";

import { CheckIcon, SparklesIcon } from "lucide-react";
import { useId } from "react";

import { useTranslation } from "@/lib/i18nClient";
import { getAutoPresetColor, PRESET_COLOR_CLASSES, PRESET_COLOR_KEYS, type PresetColorKey } from "@/lib/presetColors";
import { cn } from "@/lib/utils";

type PresetColorPickerProps = {
	value: PresetColorKey | null;
	onChange: (value: PresetColorKey | null) => void;
	// The automatic swatch previews this task's hashed colour; new tasks have no ID yet.
	presetId?: string;
	disabled?: boolean;
	labelledBy?: string;
};

const swatchClassName =
	"relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-full ring-offset-2 ring-offset-background transition sm:h-9 sm:w-9 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-ring";

export const PresetColorPicker = ({ value, onChange, presetId, disabled, labelledBy }: PresetColorPickerProps) => {
	const { t } = useTranslation();
	const name = useId();
	const colorLabels: Record<PresetColorKey, string> = {
		sky: t("Sky"),
		blue: t("Blue"),
		indigo: t("Indigo"),
		violet: t("Violet"),
		purple: t("Purple"),
		fuchsia: t("Fuchsia"),
		teal: t("Teal"),
		cyan: t("Cyan"),
	};
	const autoColor = presetId ? PRESET_COLOR_CLASSES[getAutoPresetColor(presetId)] : null;
	const isAutoSelected = value === null;

	return (
		<div
			role="radiogroup"
			aria-labelledby={labelledBy}
			aria-label={labelledBy ? undefined : t("Color")}
			className={cn("flex flex-wrap gap-2", disabled ? "pointer-events-none opacity-50" : null)}
		>
			<label
				title={t("Automatic")}
				className={cn(
					swatchClassName,
					autoColor?.tile ?? "bg-muted",
					isAutoSelected ? "ring-2 ring-foreground" : "ring-1 ring-border hover:ring-foreground/50",
				)}
			>
				<input
					type="radio"
					name={name}
					checked={isAutoSelected}
					onChange={() => onChange(null)}
					disabled={disabled}
					aria-label={t("Automatic")}
					className="sr-only"
				/>
				{isAutoSelected ? (
					<CheckIcon aria-hidden="true" className={cn("h-5 w-5", autoColor?.glyph ?? "text-foreground")} />
				) : (
					<SparklesIcon aria-hidden="true" className={cn("h-4 w-4", autoColor?.glyph ?? "text-muted-foreground")} />
				)}
			</label>
			{PRESET_COLOR_KEYS.map((key) => {
				const isSelected = value === key;
				return (
					<label
						key={key}
						title={colorLabels[key]}
						className={cn(
							swatchClassName,
							PRESET_COLOR_CLASSES[key].swatch,
							isSelected ? "ring-2 ring-foreground" : "hover:ring-2 hover:ring-foreground/30",
						)}
					>
						<input
							type="radio"
							name={name}
							value={key}
							checked={isSelected}
							onChange={() => onChange(key)}
							disabled={disabled}
							aria-label={colorLabels[key]}
							className="sr-only"
						/>
						{isSelected ? <CheckIcon aria-hidden="true" className="h-5 w-5 text-background" /> : null}
					</label>
				);
			})}
		</div>
	);
};
