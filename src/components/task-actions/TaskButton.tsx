import { useMemo } from "react";
import { PresetIconGlyph } from "@/components/task-actions/presetIcons";
import { useTranslation } from "@/lib/i18nClient";
import { type DurationKey, getLocalizedDurationBuckets } from "@/lib/points";
import type { PresetIconKey } from "@/lib/presetIcons";
import { cn } from "@/lib/utils";

type TaskButtonProps = {
	id: string;
	label: string;
	bucket: DurationKey;
	iconKey: PresetIconKey | null;
	disabled?: boolean;
	onClick: (taskId: string) => void;
};

export const TaskButton = ({ id, label, bucket, iconKey, disabled, onClick }: TaskButtonProps) => {
	const { t } = useTranslation();
	const durationBuckets = useMemo(() => getLocalizedDurationBuckets(t), [t]);
	const points = durationBuckets.find((b) => b.key === bucket)?.points ?? 0;

	// Logging stays focusable while a log is pending, so keyboard users keep their place.
	return (
		<button
			type="button"
			aria-disabled={disabled || undefined}
			aria-label={t("Log {{task}}, {{count}} points", { task: label, count: points })}
			onClick={() => {
				if (!disabled) onClick(id);
			}}
			className={cn(
				// Phones: a plain divided-list row, 48px tall, with its glyph in the same 36px slot as To do's icon tile (and
				// 13px in, matching the card's border and padding) so icons and names line up, but lighter than To do's cards.
				"flex min-h-12 w-full cursor-pointer items-center gap-3 px-[13px] py-1.5 text-left text-sm transition-[background-color,border-color,scale] duration-150 hover:bg-muted/40 active:bg-muted/70",
				"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:focus-visible:ring-inset sm:focus-visible:ring-offset-2 sm:focus-visible:ring-offset-card",
				"aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:active:bg-transparent",
				// Desktop: name-width outlined buttons.
				"sm:min-h-11 sm:w-auto sm:max-w-full sm:gap-2 sm:rounded-xl sm:border sm:border-raised-border sm:bg-raised/60 sm:px-3 sm:py-2 sm:hover:border-muted-foreground/40 sm:hover:bg-raised sm:active:scale-[0.98] sm:active:bg-muted sm:aria-disabled:hover:border-raised-border sm:aria-disabled:hover:bg-raised/60 sm:aria-disabled:active:scale-100 motion-reduce:sm:active:scale-100",
			)}
		>
			<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center sm:h-auto sm:w-auto">
				<PresetIconGlyph iconKey={iconKey} className="h-5 w-5 text-muted-foreground sm:h-4 sm:w-4" />
			</span>
			<span className="min-w-0 flex-1 truncate sm:flex-none sm:font-medium">{label}</span>
			<span aria-hidden="true" className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground sm:ml-0">
				{t("+{{points}}", { points })}
			</span>
		</button>
	);
};
