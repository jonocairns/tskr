import { PresetIconGlyph } from "@/components/task-actions/presetIcons";
import { normalizePresetColor, PRESET_COLOR_CLASSES, resolvePresetColor } from "@/lib/presetColors";
import type { PresetIconKey } from "@/lib/presetIcons";
import { cn } from "@/lib/utils";

type PresetColorTileProps = {
	// Omit the id for a task that does not exist yet; it then needs an explicit colour or shows neutral.
	id?: string;
	iconKey: PresetIconKey | null;
	color: string | null;
	size?: "md" | "sm";
	className?: string;
};

export const PresetColorTile = ({ id, iconKey, color, size = "md", className }: PresetColorTileProps) => {
	const resolved = id ? resolvePresetColor({ id, color }) : normalizePresetColor(color);
	const classes = resolved ? PRESET_COLOR_CLASSES[resolved] : null;

	return (
		<span
			aria-hidden="true"
			className={cn(
				"flex shrink-0 items-center justify-center",
				size === "md" ? "h-9 w-9 rounded-lg" : "h-7 w-7 rounded-md",
				classes?.tile ?? "bg-muted",
				className,
			)}
		>
			<PresetIconGlyph
				iconKey={iconKey}
				className={cn(size === "md" ? "h-5 w-5" : "h-4 w-4", classes?.glyph ?? "text-muted-foreground")}
			/>
		</span>
	);
};
