import { type Announcements, closestCenter, DndContext, type ScreenReaderInstructions } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Loader2Icon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { PresetEditRow, SortablePresetEditRow } from "@/components/task-actions/PresetEditRow";
import { PresetEditSheet, type PresetEditValues } from "@/components/task-actions/PresetEditSheet";
import {
	type ApprovalOverrideOption,
	PresetApprovalOverrideSelect,
	resolveApprovalOverride,
} from "@/components/task-actions/PresetFormFields";
import { PresetIconPicker } from "@/components/task-actions/PresetIconPicker";
import { TaskSearchBar } from "@/components/task-actions/TaskSearchBar";
import type { PresetSummary, PresetTemplate } from "@/components/task-actions/types";
import { usePresetReorder } from "@/components/task-actions/usePresetReorder";
import { BUCKET_WINDOW_SHORT, normalizeText } from "@/components/task-actions/utils";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { useTranslation } from "@/lib/i18nClient";
import type { DurationKey } from "@/lib/points";
import { getLocalizedDurationBuckets, getLocalizedPresetTasks } from "@/lib/points";
import type { PresetIconKey } from "@/lib/presetIcons";
import type { PresetApprovalOverride } from "@/lib/presetInput";
import { cn } from "@/lib/utils";

type TemplatesByBucket = Array<{
	bucket: ReturnType<typeof getLocalizedDurationBuckets>[number];
	templates: PresetTemplate[];
}>;

type Props = {
	defaultBucket: DurationKey;
	onCreatePreset: (
		label: string,
		bucket: DurationKey,
		isShared: boolean,
		approvalOverride?: PresetApprovalOverride,
		iconKey?: PresetIconKey | null,
	) => Promise<boolean>;
	onCreatePresetFromTemplate: (
		template: PresetTemplate,
		isShared: boolean,
		approvalOverride?: PresetApprovalOverride,
		iconKey?: PresetIconKey | null,
	) => Promise<boolean>;
	onUpdatePreset: (
		presetId: string,
		label: string,
		bucket: DurationKey,
		isShared: boolean,
		approvalOverride?: PresetApprovalOverride,
		iconKey?: PresetIconKey | null,
	) => Promise<boolean>;
	onDeletePreset: (presetId: string) => Promise<boolean>;
	onReorderPresets?: (orderedPresetIds: string[]) => Promise<boolean>;
	templatesByBucket: TemplatesByBucket;
	disabled: boolean;
	isPresetPending: boolean;
	sortedEditablePresets: PresetSummary[];
	presetDisplayLabels: Map<string, string>;
	currentUserId: string;
	canEditApprovalOverride: boolean;
	canManagePresets: boolean;
	/** The card header owns the "Add to quick log" button that opens the create dialog. */
	createModalOpen: boolean;
	onCreateModalOpenChange: (open: boolean) => void;
};

// Quick log edit mode: one reorderable list whose rows open an edit sheet.
export const PresetActionsDrawer = ({
	defaultBucket,
	onCreatePreset,
	onCreatePresetFromTemplate,
	onUpdatePreset,
	onDeletePreset,
	onReorderPresets,
	templatesByBucket,
	disabled,
	isPresetPending,
	sortedEditablePresets,
	presetDisplayLabels,
	currentUserId,
	canEditApprovalOverride,
	canManagePresets,
	createModalOpen,
	onCreateModalOpenChange: setCreateModalOpen,
}: Props) => {
	const { t } = useTranslation();
	const localizedBuckets = useMemo(() => getLocalizedDurationBuckets(t), [t]);
	const localizedPresetLabels = useMemo(() => {
		return new Map(getLocalizedPresetTasks(t).map((task) => [task.key, task.label]));
	}, [t]);
	const [customLabel, setCustomLabel] = useState("");
	const [customBucket, setCustomBucket] = useState<DurationKey>(defaultBucket);
	const [customApprovalOverride, setCustomApprovalOverride] = useState<ApprovalOverrideOption>("DEFAULT");
	const [customIsShared, setCustomIsShared] = useState(true);
	const [customIconKey, setCustomIconKey] = useState<PresetIconKey | null>(null);
	// The open edit sheet: the task as it opened (its draft starts there, so refreshes never reset it).
	const [editing, setEditing] = useState<PresetSummary | null>(null);
	// The row that takes focus once the sheet closes: the edited one, or a neighbour after a delete.
	const focusAfterCloseRef = useRef<string | null>(null);
	const listAreaRef = useRef<HTMLDivElement>(null);
	const [presetSearchQuery, setPresetSearchQuery] = useState("");
	const { isPending: isCreateActionPending, run: runCreateAction } = useAsyncAction();

	const resetCustomForm = () => {
		setCustomLabel("");
		setCustomBucket(defaultBucket);
		setCustomApprovalOverride("DEFAULT");
		setCustomIsShared(true);
		setCustomIconKey(null);
	};

	const labelOf = (preset: PresetSummary) => presetDisplayLabels.get(preset.id) ?? preset.label;
	const canCreate = customLabel.trim().length >= 2;
	const createFormDisabled = disabled || isCreateActionPending;
	const normalizedPresetSearchQuery = normalizeText(presetSearchQuery);
	const isFiltering = normalizedPresetSearchQuery.length > 0;
	const filteredEditablePresets = isFiltering
		? sortedEditablePresets.filter((preset) => normalizeText(labelOf(preset)).includes(normalizedPresetSearchQuery))
		: sortedEditablePresets;
	const sortedEditablePresetsById = useMemo(() => {
		return new Map(sortedEditablePresets.map((preset) => [preset.id, preset]));
	}, [sortedEditablePresets]);
	const canReorderPresets = !isFiltering && Boolean(onReorderPresets) && !disabled && !isPresetPending;
	const {
		sensors,
		dragOrderedPresetIds,
		activeDragPresetId,
		handleReorderDragStart,
		handleReorderDragCancel,
		handleReorderDragEnd,
	} = usePresetReorder({
		sortedEditablePresets,
		canReorderPresets,
		onReorderPresets,
	});

	const hasDragMovedRef = useRef(false);
	// Name tasks and positions instead of dnd-kit's default IDs.
	const describe = (id: string | number) => {
		const preset = sortedEditablePresetsById.get(String(id));
		return {
			task: preset ? labelOf(preset) : "",
			position: dragOrderedPresetIds.indexOf(String(id)) + 1,
			total: dragOrderedPresetIds.length,
		};
	};
	const announcements: Announcements = {
		onDragStart: ({ active }) => {
			hasDragMovedRef.current = false;
			return t("Picked up {{task}}, position {{position}} of {{total}}.", describe(active.id));
		},
		onDragOver: ({ active, over }) => {
			// dnd-kit reports the starting position straight after pickup; stay quiet until the task moves.
			if (!over || (over.id === active.id && !hasDragMovedRef.current)) return undefined;
			hasDragMovedRef.current = true;
			return t("{{task}} moved to position {{position}} of {{total}}.", {
				...describe(over.id),
				task: describe(active.id).task,
			});
		},
		onDragEnd: ({ active, over }) =>
			over
				? t("{{task}} dropped at position {{position}} of {{total}}.", {
						...describe(over.id),
						task: describe(active.id).task,
					})
				: undefined,
		onDragCancel: ({ active }) => t("Reordering cancelled. {{task}} stays where it was.", describe(active.id)),
	};
	const screenReaderInstructions: ScreenReaderInstructions = {
		draggable: t(
			"To reorder, press space or enter, move with the arrow keys, then press space or enter to drop or escape to cancel.",
		),
	};

	const handleCreatePreset = async () => {
		if (!canCreate) return;

		await runCreateAction(async () => {
			const approvalOverride = resolveApprovalOverride(canEditApprovalOverride, customApprovalOverride);
			const success = await onCreatePreset(customLabel, customBucket, customIsShared, approvalOverride, customIconKey);
			if (success) {
				resetCustomForm();
				setCreateModalOpen(false);
			}
		});
	};

	const handleCreatePresetFromTemplate = async (template: PresetTemplate) => {
		await runCreateAction(async () => {
			const approvalOverride = resolveApprovalOverride(canEditApprovalOverride, customApprovalOverride);
			const success = await onCreatePresetFromTemplate(template, customIsShared, approvalOverride, customIconKey);
			if (success) {
				resetCustomForm();
			}
		});
	};

	const handleSave = (presetId: string, values: PresetEditValues) =>
		onUpdatePreset(presetId, values.label, values.bucket, values.isShared, values.approvalOverride, values.iconKey);

	const visiblePresetIds = isFiltering ? filteredEditablePresets.map((preset) => preset.id) : dragOrderedPresetIds;
	const openEditor = (preset: PresetSummary) => {
		focusAfterCloseRef.current = preset.id;
		setEditing(preset);
	};
	const handleDelete = async (presetId: string) => {
		const index = visiblePresetIds.indexOf(presetId);
		const success = await onDeletePreset(presetId);
		if (success) {
			focusAfterCloseRef.current = visiblePresetIds[index + 1] ?? visiblePresetIds[index - 1] ?? null;
		}
		return success;
	};
	// Back to the edited row (or its neighbour after a delete), else the filter once the list is empty.
	const focusAfterClose = () => {
		const target = focusAfterCloseRef.current;
		const row = target
			? listAreaRef.current?.querySelector<HTMLElement>(`[data-preset-edit-id="${CSS.escape(target)}"]`)
			: null;
		(row ?? listAreaRef.current?.querySelector<HTMLElement>("input"))?.focus({ preventScroll: true });
	};

	const rowProps = (preset: PresetSummary) => ({
		preset,
		label: labelOf(preset),
		onOpen: () => openEditor(preset),
	});

	// Phones: the same divided list as logging (a top rule here, one under each row). Desktop: a bordered list.
	const listClassName =
		"max-sm:border-t max-sm:border-border sm:divide-y sm:divide-border sm:rounded-xl sm:border sm:border-border";

	const createFormPanel = (
		<div className="space-y-3">
			<div className="space-y-2">
				<Label htmlFor="custom-name" className="text-xs text-muted-foreground">
					{t("Task name")}
				</Label>
				<Input
					id="custom-name"
					placeholder={t("Name your task")}
					value={customLabel}
					onChange={(event) => setCustomLabel(event.target.value)}
					disabled={createFormDisabled}
					className="h-11 sm:h-9"
				/>
			</div>
			<div className="space-y-2">
				<Label htmlFor="custom-icon" className="text-xs text-muted-foreground">
					{t("Icon")}
				</Label>
				<PresetIconPicker
					id="custom-icon"
					value={customIconKey}
					onChange={setCustomIconKey}
					disabled={createFormDisabled}
					className="h-11 sm:h-9"
					placeholder={t("Pick an icon")}
					searchPlaceholder={t("Search icons...")}
					noneLabel={t("No icon")}
					noResultsLabel={t("No icon found.")}
				/>
			</div>
			<div className="space-y-2">
				<p className="text-xs font-medium text-muted-foreground">{t("Effort")}</p>
				<div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("Effort")}>
					{localizedBuckets.map((bucket) => {
						const isSelected = customBucket === bucket.key;
						return (
							<label
								key={bucket.key}
								className={cn(
									"flex w-full flex-col items-start rounded-lg border p-3 text-left transition",
									isSelected && "border-primary bg-primary/5",
									disabled ? "pointer-events-none opacity-50" : "hover:border-primary",
								)}
							>
								<input
									type="radio"
									name="custom-bucket"
									value={bucket.key}
									checked={isSelected}
									onChange={() => setCustomBucket(bucket.key)}
									className="sr-only"
									disabled={createFormDisabled}
								/>
								<span className="text-sm font-semibold">{bucket.label}</span>
								<span className="text-xs text-muted-foreground">
									{t("{{count}} pts · {{window}}", {
										count: bucket.points,
										window: BUCKET_WINDOW_SHORT[bucket.key],
									})}
								</span>
							</label>
						);
					})}
				</div>
			</div>
			{canEditApprovalOverride ? (
				<div className="space-y-2">
					<p className="text-xs font-medium text-muted-foreground">{t("Approval")}</p>
					<PresetApprovalOverrideSelect
						value={customApprovalOverride}
						onChange={setCustomApprovalOverride}
						disabled={createFormDisabled}
						className="h-11 sm:h-9"
					/>
				</div>
			) : null}
			{canManagePresets ? (
				<div className="space-y-2">
					<label className="flex items-center gap-2">
						<input
							type="checkbox"
							checked={customIsShared}
							onChange={(event) => setCustomIsShared(event.target.checked)}
							disabled={createFormDisabled}
							className="h-4 w-4"
						/>
						<span className="text-sm">{t("Share with household")}</span>
					</label>
					<p className="text-xs text-muted-foreground">
						{customIsShared ? t("Everyone can see and use this task") : t("Only you can see and use this task")}
					</p>
				</div>
			) : null}
			<Button
				type="button"
				className="h-auto min-h-11 w-full whitespace-normal px-3 py-2 text-center leading-tight sm:min-h-9"
				onClick={handleCreatePreset}
				disabled={createFormDisabled || !canCreate}
			>
				{isPresetPending || isCreateActionPending ? <Loader2Icon className="mr-2 h-4 w-4 animate-spin" /> : null}
				{t("Add to quick log")}
			</Button>
			<Button
				type="button"
				variant="outline"
				className="h-11 w-full sm:h-9"
				onClick={() => setCreateModalOpen(false)}
				disabled={createFormDisabled}
			>
				{t("Cancel")}
			</Button>
			{canManagePresets && templatesByBucket.length > 0 ? (
				<div className="space-y-2">
					<p className="text-xs font-medium text-muted-foreground">{t("Templates")}</p>
					<div className="flex flex-wrap gap-2">
						{templatesByBucket.flatMap(({ templates }) =>
							templates.map((template) => (
								<Button
									key={template.key}
									type="button"
									variant="outline"
									size="sm"
									className="rounded-full px-3"
									onClick={() => handleCreatePresetFromTemplate(template)}
									disabled={createFormDisabled}
								>
									{localizedPresetLabels.get(template.key) ?? template.label}
								</Button>
							)),
						)}
					</div>
				</div>
			) : null}
		</div>
	);

	return (
		<div ref={listAreaRef} className="space-y-4">
			<TaskSearchBar searchQuery={presetSearchQuery} onSearchChange={setPresetSearchQuery} />
			{sortedEditablePresets.length === 0 ? (
				<p className="text-xs text-muted-foreground">{t("No tasks yet")}</p>
			) : filteredEditablePresets.length === 0 ? (
				<p className="text-xs text-muted-foreground">{t("No tasks match that search.")}</p>
			) : isFiltering || !onReorderPresets ? (
				<ul className={listClassName}>
					{filteredEditablePresets.map((preset) => (
						<PresetEditRow key={preset.id} {...rowProps(preset)} />
					))}
				</ul>
			) : (
				<DndContext
					sensors={sensors}
					collisionDetection={closestCenter}
					accessibility={{ announcements, screenReaderInstructions }}
					onDragStart={handleReorderDragStart}
					onDragEnd={handleReorderDragEnd}
					onDragCancel={handleReorderDragCancel}
				>
					<SortableContext items={dragOrderedPresetIds} strategy={verticalListSortingStrategy}>
						<ul className={cn(listClassName, activeDragPresetId ? "select-none" : null)}>
							{dragOrderedPresetIds.map((presetId) => {
								const preset = sortedEditablePresetsById.get(presetId);
								return preset ? (
									<SortablePresetEditRow key={preset.id} {...rowProps(preset)} canReorder={canReorderPresets} />
								) : null;
							})}
						</ul>
					</SortableContext>
				</DndContext>
			)}
			{isFiltering && filteredEditablePresets.length > 0 ? (
				<p className="text-xs text-muted-foreground">{t("Clear search to reorder tasks.")}</p>
			) : null}
			{editing ? (
				<PresetEditSheet
					key={editing.id}
					preset={editing}
					label={labelOf(sortedEditablePresetsById.get(editing.id) ?? editing)}
					isRemoved={!sortedEditablePresetsById.has(editing.id)}
					disabled={disabled}
					canDelete={editing.createdById === currentUserId}
					canManagePresets={canManagePresets}
					canEditApprovalOverride={canEditApprovalOverride}
					onSave={(values) => handleSave(editing.id, values)}
					onDelete={() => handleDelete(editing.id)}
					onClose={() => setEditing(null)}
					onFocusAfterClose={focusAfterClose}
				/>
			) : null}
			<Dialog open={createModalOpen} onOpenChange={setCreateModalOpen}>
				{createModalOpen ? (
					<DialogContent closeLabel={t("Close")} className="sm:max-w-2xl">
						<DialogTitle className="pr-10">{t("Add to quick log")}</DialogTitle>
						{createFormPanel}
					</DialogContent>
				) : null}
			</Dialog>
		</div>
	);
};
