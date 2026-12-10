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
				"flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg bg-muted/50 px-3 py-2 text-left text-sm transition-[background-color,border-color,scale] duration-150 hover:bg-muted active:scale-[0.98] motion-reduce:active:scale-100",
				"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
				"aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-muted/50 aria-disabled:active:scale-100",
				"sm:min-h-11 sm:w-auto sm:max-w-full sm:gap-2 sm:rounded-xl sm:border sm:border-raised-border sm:bg-raised/60 sm:hover:border-muted-foreground/40 sm:hover:bg-raised sm:active:bg-muted sm:aria-disabled:hover:border-raised-border sm:aria-disabled:hover:bg-raised/60",
			)}
		>
			<PresetIconGlyph iconKey={iconKey} className="h-4 w-4 shrink-0 text-muted-foreground" />
			<span className="min-w-0 flex-1 truncate font-medium sm:flex-none">{label}</span>
			<span aria-hidden="true" className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground sm:ml-0">
				{t("+{{points}}", { points })}
			</span>
		</button>
	);
};
