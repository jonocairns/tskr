import { Loader2Icon, Trash2Icon } from "lucide-react";
import { type SyntheticEvent, useRef, useState } from "react";

import { TaskIconTile, TaskPoints } from "@/components/TaskCardParts";
import { PresetDeleteDialog } from "@/components/task-actions/PresetDeleteDialog";
import {
	type ApprovalOverrideOption,
	PresetApprovalOverrideSelect,
	PresetBucketSelect,
	resolveApprovalOverride,
} from "@/components/task-actions/PresetFormFields";
import { PresetIconPicker } from "@/components/task-actions/PresetIconPicker";
import type { PresetSummary } from "@/components/task-actions/types";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { useTranslation } from "@/lib/i18nClient";
import { type DurationKey, getBucketPoints } from "@/lib/points";
import type { PresetIconKey } from "@/lib/presetIcons";
import type { PresetApprovalOverride } from "@/lib/presetInput";
import { cn } from "@/lib/utils";

// 44px tap targets on phones, like the other sheets.
const CONTROL_CLASS_NAME = "h-11 sm:h-9";

export type PresetEditValues = {
	label: string;
	bucket: DurationKey;
	isShared: boolean;
	approvalOverride: PresetApprovalOverride;
	iconKey: PresetIconKey | null;
};

type Draft = {
	label: string;
	bucket: DurationKey;
	iconKey: PresetIconKey | null;
	isShared: boolean;
	approvalOverride: ApprovalOverrideOption;
};

const draftOf = (preset: PresetSummary): Draft => ({
	label: preset.label,
	bucket: preset.bucket,
	iconKey: preset.iconKey,
	isShared: preset.isShared,
	approvalOverride: preset.approvalOverride ?? "DEFAULT",
});

const isDraftChanged = (draft: Draft, saved: Draft) =>
	draft.label.trim() !== saved.label.trim() ||
	draft.bucket !== saved.bucket ||
	draft.iconKey !== saved.iconKey ||
	draft.isShared !== saved.isShared ||
	draft.approvalOverride !== saved.approvalOverride;

type Props = {
	/** The task as the sheet opened; the draft starts here, so refreshes never reset it. */
	preset: PresetSummary;
	label: string;
	/** The task has left the list since the sheet opened (deleted elsewhere). */
	isRemoved: boolean;
	disabled: boolean;
	canDelete: boolean;
	canManagePresets: boolean;
	canEditApprovalOverride: boolean;
	onSave: (values: PresetEditValues) => Promise<boolean>;
	onDelete: () => Promise<boolean>;
	onClose: () => void;
	/** Moves focus back to the list once the sheet has gone. */
	onFocusAfterClose: () => void;
};

// One Quick log task's edit sheet: a bottom sheet on phones and a centred dialog from sm, like Manage's. The parent
// mounts it per task (keyed by id) and unmounts it to close.
export const PresetEditSheet = ({
	preset,
	label,
	isRemoved,
	disabled,
	canDelete,
	canManagePresets,
	canEditApprovalOverride,
	onSave,
	onDelete,
	onClose,
	onFocusAfterClose,
}: Props) => {
	const { t } = useTranslation();
	const [baseline] = useState(() => draftOf(preset));
	const [draft, setDraft] = useState(baseline);
	const [confirmingDiscard, setConfirmingDiscard] = useState(false);
	const { isPending, run } = useAsyncAction();
	const sheetRef = useRef<HTMLDivElement>(null);
	// Where focus goes back to in the sheet when "Keep editing" closes the discard prompt.
	const sheetFocusRef = useRef<HTMLElement | null>(null);
	const isDirty = isDraftChanged(draft, baseline);
	const canSave = isDirty && draft.label.trim().length >= 2;
	const fieldsDisabled = disabled || isPending;
	const id = `preset-edit-${preset.id}`;
	const updateDraft = (updates: Partial<Draft>) => setDraft((current) => ({ ...current, ...updates }));

	// Escape, the scrim, the close button and Cancel all come here, so an edited draft is never lost silently. The
	// sheet stays open while saving or deleting, so the result always lands on the sheet that asked for it.
	const requestClose = () => {
		if (isPending) {
			return;
		}
		if (isDirty && !isRemoved) {
			sheetFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
			setConfirmingDiscard(true);
		} else {
			onClose();
		}
	};

	// Runs once dialogs settle: back into the sheet after "Keep editing", otherwise to the list.
	const restoreFocus = () =>
		requestAnimationFrame(() => {
			const sheet = sheetRef.current;
			if (sheet) {
				const previous = sheetFocusRef.current;
				(previous && sheet.contains(previous) ? previous : sheet).focus();
				return;
			}
			onFocusAfterClose();
		});

	const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!canSave || fieldsDisabled) return;
		await run(async () => {
			const success = await onSave({
				label: draft.label,
				bucket: draft.bucket,
				isShared: draft.isShared,
				approvalOverride: resolveApprovalOverride(canEditApprovalOverride, draft.approvalOverride),
				iconKey: draft.iconKey,
			});
			if (success) onClose();
		});
	};

	const handleDelete = () =>
		void run(async () => {
			if (await onDelete()) onClose();
		});

	return (
		<>
			<Dialog
				open
				onOpenChange={(open) => {
					if (!open) requestClose();
				}}
			>
				<DialogContent
					closeLabel={t("Close")}
					ref={sheetRef}
					aria-describedby={undefined}
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						restoreFocus();
					}}
				>
					{isRemoved && !isPending ? (
						<>
							<DialogTitle className="pr-10">{t("Task removed")}</DialogTitle>
							<DialogDescription>{t("This task is no longer on the list.")}</DialogDescription>
						</>
					) : (
						<form onSubmit={handleSubmit} className="grid gap-4">
							<div className="flex items-center gap-3 pr-10">
								<TaskIconTile iconKey={draft.iconKey} />
								<DialogTitle className="min-w-0 flex-1">{label}</DialogTitle>
								<TaskPoints points={getBucketPoints(draft.bucket)} />
							</div>
							<div className="grid gap-4 sm:grid-cols-2">
								<div className="space-y-2">
									<Label htmlFor={`${id}-name`} className="text-xs text-muted-foreground">
										{t("Task name")}
									</Label>
									<Input
										id={`${id}-name`}
										value={draft.label}
										onChange={(event) => updateDraft({ label: event.target.value })}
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
										value={draft.iconKey}
										onChange={(iconKey) => updateDraft({ iconKey })}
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
										value={draft.bucket}
										onChange={(bucket) => updateDraft({ bucket })}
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
											value={draft.approvalOverride}
											onChange={(approvalOverride) => updateDraft({ approvalOverride })}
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
										checked={draft.isShared}
										onChange={(event) => updateDraft({ isShared: event.target.checked })}
										disabled={fieldsDisabled}
										className="h-4 w-4"
									/>
									<span className="text-sm">{t("Share with household")}</span>
								</label>
							) : null}
							{/* Phones stack full-width actions with Save on top, like the confirmation dialogs' footers;
							    desktop keeps one row with Delete task at the left. */}
							<div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
								{canDelete ? (
									<PresetDeleteDialog presetId={preset.id} label={label} onDelete={handleDelete}>
										<Button
											type="button"
											variant="ghost"
											disabled={fieldsDisabled}
											className={cn(
												CONTROL_CLASS_NAME,
												"w-full text-destructive hover:bg-destructive/10 hover:text-destructive sm:-ml-3 sm:w-auto",
											)}
										>
											<Trash2Icon aria-hidden="true" />
											{t("Delete task")}
										</Button>
									</PresetDeleteDialog>
								) : null}
								<span className="hidden flex-1 sm:block" />
								<Button
									type="button"
									variant="outline"
									onClick={requestClose}
									disabled={isPending}
									className={cn(CONTROL_CLASS_NAME, "w-full sm:w-auto")}
								>
									{t("Cancel")}
								</Button>
								<Button
									type="submit"
									disabled={fieldsDisabled || !canSave}
									className={cn(CONTROL_CLASS_NAME, "w-full sm:w-auto sm:min-w-20")}
								>
									{isPending ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
									{t("Save")}
								</Button>
							</div>
						</form>
					)}
				</DialogContent>
			</Dialog>
			<AlertDialog open={confirmingDiscard} onOpenChange={setConfirmingDiscard}>
				<AlertDialogContent
					onCloseAutoFocus={(event) => {
						// The prompt has no trigger, so focus is placed by hand: back into the sheet, or after it.
						event.preventDefault();
						restoreFocus();
					}}
				>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Discard changes?")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("Your changes to {{task}} haven't been saved.", { task: label })}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("Keep editing")}</AlertDialogCancel>
						<AlertDialogAction type="button" onClick={onClose}>
							{t("Discard")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
};
