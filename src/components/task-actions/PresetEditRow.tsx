import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDownIcon, GripVerticalIcon, Loader2Icon, Trash2Icon } from "lucide-react";
import type { CSSProperties, HTMLAttributes, Ref, SyntheticEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { PresetDeleteDialog } from "@/components/task-actions/PresetDeleteDialog";
import {
	type ApprovalOverrideOption,
	PresetApprovalOverrideSelect,
	PresetBucketSelect,
	resolveApprovalOverride,
} from "@/components/task-actions/PresetFormFields";
import { PresetIconPicker } from "@/components/task-actions/PresetIconPicker";
import { PresetIconGlyph } from "@/components/task-actions/presetIcons";
import type { PresetSummary } from "@/components/task-actions/types";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { useTranslation } from "@/lib/i18nClient";
import { type DurationKey, getBucketPoints } from "@/lib/points";
import type { PresetIconKey } from "@/lib/presetIcons";
import type { PresetApprovalOverride } from "@/lib/presetInput";
import { cn } from "@/lib/utils";

// 44px tap targets on phones, like the other Quick log and Manage sheets.
const CONTROL_CLASS_NAME = "h-11 sm:h-9";

export type PresetEditValues = {
	label: string;
	bucket: DurationKey;
	isShared: boolean;
	approvalOverride: PresetApprovalOverride;
	iconKey: PresetIconKey | null;
};

type PresetEditRowProps = {
	preset: PresetSummary;
	label: string;
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	disabled: boolean;
	canDelete: boolean;
	canManagePresets: boolean;
	canEditApprovalOverride: boolean;
	onSave: (values: PresetEditValues) => Promise<boolean>;
	onDelete: () => Promise<boolean>;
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

const PresetEditForm = ({
	id,
	preset,
	label,
	disabled,
	canDelete,
	canManagePresets,
	canEditApprovalOverride,
	onSave,
	onDelete,
	onCancel,
}: Omit<PresetEditRowProps, "isOpen" | "onOpenChange"> & { id: string; onCancel: () => void }) => {
	const { t } = useTranslation();
	const [name, setName] = useState(preset.label);
	const [bucket, setBucket] = useState<DurationKey>(preset.bucket);
	const [iconKey, setIconKey] = useState<PresetIconKey | null>(preset.iconKey);
	const [isShared, setIsShared] = useState(preset.isShared);
	const [approvalOverride, setApprovalOverride] = useState<ApprovalOverrideOption>(
		preset.approvalOverride ?? "DEFAULT",
	);
	const { isPending, run } = useAsyncAction();
	const canSave = name.trim().length >= 2;
	const fieldsDisabled = disabled || isPending;

	const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!canSave) return;
		await run(() =>
			onSave({
				label: name,
				bucket,
				isShared,
				approvalOverride: resolveApprovalOverride(canEditApprovalOverride, approvalOverride),
				iconKey,
			}),
		);
	};

	return (
		<form
			id={id}
			aria-label={t("Edit {{task}}", { task: label })}
			onSubmit={handleSubmit}
			className="space-y-4 border-t border-border bg-muted/20 px-4 py-4 sm:pl-20"
		>
			<div className="grid gap-4 sm:grid-cols-2">
				<div className="space-y-2">
					<Label htmlFor={`${id}-name`} className="text-xs text-muted-foreground">
						{t("Task name")}
					</Label>
					<Input
						id={`${id}-name`}
						value={name}
						onChange={(event) => setName(event.target.value)}
						disabled={fieldsDisabled}
						className={CONTROL_CLASS_NAME}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor={`${id}-icon`} className="text-xs text-muted-foreground">
						{t("Icon")}
					</Label>
					<PresetIconPicker
						id={`${id}-icon`}
						value={iconKey}
						onChange={setIconKey}
						disabled={fieldsDisabled}
						className={CONTROL_CLASS_NAME}
						placeholder={t("Pick an icon")}
						searchPlaceholder={t("Search icons...")}
						noneLabel={t("No icon")}
						noResultsLabel={t("No icon found.")}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor={`${id}-bucket`} className="text-xs text-muted-foreground">
						{t("Effort")}
					</Label>
					<PresetBucketSelect
						id={`${id}-bucket`}
						value={bucket}
						onChange={setBucket}
						disabled={fieldsDisabled}
						className={CONTROL_CLASS_NAME}
					/>
				</div>
				{canEditApprovalOverride ? (
					<div className="space-y-2">
						<Label htmlFor={`${id}-approval`} className="text-xs text-muted-foreground">
							{t("Approval")}
						</Label>
						<PresetApprovalOverrideSelect
							id={`${id}-approval`}
							value={approvalOverride}
							onChange={setApprovalOverride}
							disabled={fieldsDisabled}
							className={CONTROL_CLASS_NAME}
						/>
					</div>
				) : null}
			</div>
			{canManagePresets ? (
				<label className="flex items-center gap-2">
					<input
						type="checkbox"
						checked={isShared}
						onChange={(event) => setIsShared(event.target.checked)}
						disabled={fieldsDisabled}
						className="h-4 w-4"
					/>
					<span className="text-sm">{t("Share with household")}</span>
				</label>
			) : null}
			<div className="flex flex-wrap items-center gap-2">
				{canDelete ? (
					<PresetDeleteDialog presetId={preset.id} label={label} onDelete={() => void run(onDelete)}>
						<Button
							type="button"
							variant="ghost"
							disabled={fieldsDisabled}
							className={cn(
								CONTROL_CLASS_NAME,
								"-ml-3 text-destructive hover:bg-destructive/10 hover:text-destructive",
							)}
						>
							<Trash2Icon aria-hidden="true" />
							{t("Delete task")}
						</Button>
					</PresetDeleteDialog>
				) : null}
				<div className="ml-auto flex gap-2">
					<Button
						type="button"
						variant="outline"
						onClick={onCancel}
						disabled={isPending}
						className={CONTROL_CLASS_NAME}
					>
						{t("Cancel")}
					</Button>
					<Button type="submit" disabled={fieldsDisabled || !canSave} className={CONTROL_CLASS_NAME}>
						{isPending ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
						{t("Save")}
					</Button>
				</div>
			</div>
		</form>
	);
};

const RowFrame = ({ rowRef, style, isDragging = false, handle, ...props }: RowFrameProps) => {
	const { preset, label, isOpen, onOpenChange } = props;
	const { t } = useTranslation();
	const formId = useId();
	const rowButtonRef = useRef<HTMLButtonElement>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const wasOpenRef = useRef(isOpen);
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

	// Closing from inside the form (Save, Cancel) would drop focus with it, so hand it back to the row.
	useEffect(() => {
		if (wasOpenRef.current && !isOpen) {
			const active = document.activeElement;
			if (!active || active === document.body || containerRef.current?.contains(active)) {
				rowButtonRef.current?.focus();
			}
		}
		wasOpenRef.current = isOpen;
	}, [isOpen]);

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
			<div ref={containerRef}>
				<div
					className={cn(
						"flex min-h-12 items-stretch transition-colors hover:bg-muted/40 motion-reduce:transition-none sm:min-h-13",
						isOpen ? "bg-muted/20" : null,
					)}
				>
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
						ref={rowButtonRef}
						aria-label={t("Edit {{task}}", { task: label })}
						aria-expanded={isOpen}
						aria-controls={isOpen ? formId : undefined}
						onClick={() => onOpenChange(!isOpen)}
						className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 pr-3 text-left focus-visible:outline-none sm:py-3 sm:pl-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
						<ChevronDownIcon
							aria-hidden="true"
							className={cn(
								"h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
								isOpen ? "rotate-180" : null,
							)}
						/>
					</button>
				</div>
				{isOpen ? <PresetEditForm id={formId} {...props} onCancel={() => onOpenChange(false)} /> : null}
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
