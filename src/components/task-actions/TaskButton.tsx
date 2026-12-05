import { PencilIcon, Trash2Icon } from "lucide-react";
import type { KeyboardEvent } from "react";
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
	const isTileInteractive = !isEditMode;
	const rootClassName =
		"group flex min-h-14 w-full items-center gap-3 rounded-xl border border-raised-border bg-raised px-3 text-left shadow-sm transition hover:border-primary/60 hover:bg-accent/30 hover:shadow-md";
	const handleTileActivate = () => {
		if (!isTileInteractive || disabled) {
			return;
		}

		onClick(id);
	};
	const handleTileKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!isTileInteractive || disabled) {
			return;
		}
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			onClick(id);
		}
	};
	const interactiveProps = isTileInteractive
		? {
				role: "button" as const,
				tabIndex: disabled ? -1 : 0,
				"aria-disabled": disabled,
				"aria-label": t("Log {{task}}, {{count}} points", { task: label, count: points }),
				onClick: handleTileActivate,
				onKeyDown: handleTileKeyDown,
			}
		: {};

	return (
		<div
			{...interactiveProps}
			className={cn(
				rootClassName,
				isTileInteractive ? "cursor-pointer py-2.5 hover:-translate-y-0.5 text-sm font-medium" : "py-1.5 text-sm",
				disabled ? "opacity-50" : null,
			)}
		>
			<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
				<PresetIconGlyph iconKey={iconKey} className="h-5 w-5 text-foreground" />
			</span>
			<span className="min-w-0 flex-1 truncate font-semibold">{label}</span>
			{isEditMode ? (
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
			) : (
				<span aria-hidden="true" className="shrink-0 font-semibold tabular-nums text-foreground">
					{t("+{{points}}", { points })}
				</span>
			)}
		</div>
	);
};
