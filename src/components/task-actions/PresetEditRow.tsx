import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRightIcon, GripVerticalIcon } from "lucide-react";
import type { CSSProperties, HTMLAttributes, Ref } from "react";

import { PresetIconGlyph } from "@/components/task-actions/presetIcons";
import type { PresetSummary } from "@/components/task-actions/types";
import { useTranslation } from "@/lib/i18nClient";
import { getBucketPoints } from "@/lib/points";
import { cn } from "@/lib/utils";

type PresetEditRowProps = {
	preset: PresetSummary;
	label: string;
	/** Opens the task's edit sheet. */
	onOpen: () => void;
};

type HandleProps = {
	ref?: Ref<HTMLButtonElement>;
	props?: HTMLAttributes<HTMLButtonElement>;
	// Filtering hides the order, so the grip stays visible but inert.
	inert?: boolean;
};

type RowFrameProps = PresetEditRowProps & {
	rowRef?: Ref<HTMLLIElement>;
	style?: CSSProperties;
	isDragging?: boolean;
	handle: HandleProps;
};

const RowFrame = ({ rowRef, style, isDragging = false, handle, ...props }: RowFrameProps) => {
	const { preset, label, onOpen } = props;
	const { t } = useTranslation();
	const points = getBucketPoints(preset.bucket);
	// Points, then only what differs from the usual shared, completer's-default task.
	const meta = [
		t("+{{count}} pts", { count: points }),
		preset.isShared ? null : t("Only you"),
		preset.approvalOverride === "REQUIRE" ? t("Needs approval") : null,
		preset.approvalOverride === "SKIP" ? t("No approval") : null,
	]
		.filter(Boolean)
		.join(" · ");

	return (
		<li
			ref={rowRef}
			style={style}
			className={cn(
				// Phones: a rule under each row of the divided list. Desktop: rows inside the rounded, bordered list.
				"relative overflow-hidden bg-card max-sm:border-b max-sm:border-border sm:first:rounded-t-xl sm:last:rounded-b-xl",
				isDragging ? "z-10 rounded-xl bg-raised shadow-lg ring-1 ring-raised-border" : null,
			)}
		>
			<div className="flex min-h-12 items-stretch transition-colors hover:bg-muted/40 motion-reduce:transition-none sm:min-h-13">
				<button
					type="button"
					ref={handle.ref}
					{...handle.props}
					aria-label={t("Reorder {{task}}", { task: label })}
					disabled={handle.inert}
					className={cn(
						"flex w-11 shrink-0 touch-none items-center justify-center rounded-md text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
						handle.inert
							? "cursor-not-allowed opacity-40"
							: "cursor-grab hover:text-foreground active:cursor-grabbing aria-disabled:cursor-not-allowed aria-disabled:opacity-40",
						isDragging ? "cursor-grabbing text-foreground" : null,
					)}
				>
					<GripVerticalIcon className="h-4 w-4" aria-hidden="true" />
				</button>
				<button
					type="button"
					// The edit sheet hands focus back here by id, after a refresh or a reorder may have re-rendered the row.
					data-preset-edit-id={preset.id}
					aria-label={t("Edit {{task}}", { task: label })}
					aria-haspopup="dialog"
					onClick={onOpen}
					className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 pr-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-muted/70 sm:py-3 sm:pl-2"
				>
					{/* Phones: the same 36px glyph slot and regular-weight name as the Quick log rows. */}
					<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center sm:h-auto sm:w-auto">
						<PresetIconGlyph iconKey={preset.iconKey} className="h-5 w-5 text-muted-foreground sm:h-4 sm:w-4" />
					</span>
					<span className="min-w-0 flex-1 truncate text-sm sm:font-medium">{label}</span>
					<span className="shrink-0 text-xs text-muted-foreground tabular-nums">
						<span className="max-sm:hidden">{meta}</span>
						<span className="sm:hidden">{t("+{{points}}", { points })}</span>
					</span>
					<ChevronRightIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</div>
		</li>
	);
};

// Only the grip starts a drag, so the rest of the row scrolls normally on touch screens.
export const SortablePresetEditRow = ({ canReorder, ...props }: PresetEditRowProps & { canReorder: boolean }) => {
	const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
		id: props.preset.id,
		disabled: !canReorder,
	});

	return (
		<RowFrame
			{...props}
			rowRef={setNodeRef}
			// The list only reorders vertically, so the row never drifts sideways.
			style={{ transform: CSS.Translate.toString(transform && { ...transform, x: 0 }), transition }}
			isDragging={isDragging}
			handle={{ ref: setActivatorNodeRef, props: { ...attributes, ...listeners } }}
		/>
	);
};

export const PresetEditRow = (props: PresetEditRowProps) => <RowFrame {...props} handle={{ inert: true }} />;
