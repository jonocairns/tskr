import { PencilIcon, Trash2Icon } from "lucide-react";
import { useMemo } from "react";
import { PresetDeleteDialog } from "@/components/task-actions/PresetDeleteDialog";
import { PresetIconGlyph } from "@/components/task-actions/presetIcons";
import { Button } from "@/components/ui/Button";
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
	isEditMode?: boolean;
	onEdit?: (taskId: string) => void;
	onDelete?: (taskId: string) => void;
	canDelete?: boolean;
};

export const TaskButton = ({
	id,
	label,
	bucket,
	iconKey,
	disabled,
	onClick,
	isEditMode = false,
	onEdit,
	onDelete,
	canDelete = false,
}: TaskButtonProps) => {
	const { t } = useTranslation();
	const durationBuckets = useMemo(() => getLocalizedDurationBuckets(t), [t]);
	const points = durationBuckets.find((b) => b.key === bucket)?.points ?? 0;
	const rootClassName =
		"group flex min-h-14 w-full items-center gap-3 rounded-xl border border-raised-border bg-raised px-3 text-left text-sm shadow-sm transition hover:border-primary/60 hover:bg-accent/30 hover:shadow-md";
	const icon = (
		<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
			<PresetIconGlyph iconKey={iconKey} className="h-5 w-5 text-foreground" />
		</span>
	);
	const name = <span className="min-w-0 flex-1 truncate font-semibold">{label}</span>;

	if (!isEditMode) {
		// A real button: keyboard activation and disabled state come for free. Spans only inside.
		return (
			<button
				type="button"
				disabled={disabled}
				aria-label={t("Log {{task}}, {{count}} points", { task: label, count: points })}
				onClick={() => onClick(id)}
				className={cn(
					rootClassName,
					"cursor-pointer py-2.5 font-medium hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0",
				)}
			>
				{icon}
				{name}
				<span aria-hidden="true" className="shrink-0 font-semibold tabular-nums text-foreground">
					{t("+{{points}}", { points })}
				</span>
			</button>
		);
	}

	// Edit mode holds its own buttons, so the tile itself cannot be one.
	return (
		<div className={cn(rootClassName, "py-1.5", disabled ? "opacity-50" : null)}>
			{icon}
			{name}
			<div className="flex shrink-0 items-center overflow-hidden rounded-lg border border-border/70">
				<Button
					type="button"
					variant="ghost"
					size="icon"
					onClick={() => onEdit?.(id)}
					disabled={disabled}
					aria-label={t("Edit task")}
					className="h-11 w-11 rounded-none border-0 bg-background/70"
				>
					<PencilIcon className="h-5 w-5" />
				</Button>
				{canDelete ? (
					<PresetDeleteDialog presetId={id} label={label} onDelete={() => onDelete?.(id)}>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							disabled={disabled}
							aria-label={t("Delete task")}
							className="h-11 w-11 rounded-none border-0 border-l border-border/70 bg-destructive/5"
						>
							<Trash2Icon className="h-5 w-5 text-destructive" />
						</Button>
					</PresetDeleteDialog>
				) : null}
			</div>
		</div>
	);
};
