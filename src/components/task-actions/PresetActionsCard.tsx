"use client";

import { PencilIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

import { QUICK_LOG_ANCHOR } from "@/components/PointsSummary";
import { useTaskActions } from "@/components/task-actions/Context";
import { OneOffTaskModal } from "@/components/task-actions/OneOffTaskModal";
import { PresetActionsManager } from "@/components/task-actions/PresetActionsManager";
import { TaskConfirmationDialog } from "@/components/task-actions/TaskConfirmationDialog";
import { TaskGrid } from "@/components/task-actions/TaskGrid";
import { TaskSearchBar } from "@/components/task-actions/TaskSearchBar";
import { useLocalizedPresetOptions } from "@/components/task-actions/useLocalizedPresetOptions";
import { normalizeText, selectUsualPresets, sortEditablePresets } from "@/components/task-actions/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { useLogMutation } from "@/hooks/useLogMutation";
import { useTranslation } from "@/lib/i18nClient";
import type { DurationKey } from "@/lib/points";
import { cn } from "@/lib/utils";

type PresetActionsCardProps = {
	headerAction?: ReactNode;
	usualPresetIds?: string[];
};

export const PresetActionsCard = ({ headerAction, usualPresetIds = [] }: PresetActionsCardProps) => {
	const {
		householdId,
		presetOptions,
		customPresets,
		currentUserId,
		currentUserRole,
		disabled,
		defaultBucket,
		logPreset,
	} = useTaskActions();
	const [lastPressedTaskId, setLastPressedTaskId] = useState<string | null>(null);
	const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
	const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
	const [oneOffModalOpen, setOneOffModalOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [isEditMode, setIsEditMode] = useState(false);
	const [addModalOpen, setAddModalOpen] = useState(false);
	// Held here, above anything a refresh remounts, so logging keeps the phone list open.
	const [phoneListExpanded, setPhoneListExpanded] = useState(false);

	const { t } = useTranslation();
	const canManagePresets = currentUserRole !== "DOER";
	const createLogMutation = useLogMutation();

	const { localizedPresetOptions } = useLocalizedPresetOptions(presetOptions, t);
	const sortedEditablePresets = useMemo(() => {
		return sortEditablePresets(customPresets, currentUserId);
	}, [customPresets, currentUserId]);
	const localizedLabelById = useMemo(() => {
		return new Map(localizedPresetOptions.map((preset) => [preset.id, preset.label]));
	}, [localizedPresetOptions]);
	const sortedLocalizedPresets = useMemo(() => {
		return sortedEditablePresets.map((preset) => ({
			id: preset.id,
			label: localizedLabelById.get(preset.id) ?? preset.label,
			bucket: preset.bucket,
			templateKey: preset.templateKey,
			iconKey: preset.iconKey,
			isShared: preset.isShared,
			sortOrder: preset.sortOrder,
		}));
	}, [localizedLabelById, sortedEditablePresets]);
	const normalizedQuery = normalizeText(searchQuery);
	const isFiltering = normalizedQuery.length > 0;
	const filteredPresets = isFiltering
		? sortedLocalizedPresets.filter((preset) => normalizeText(preset.label).includes(normalizedQuery))
		: sortedLocalizedPresets;
	const usualPresets = useMemo(
		() => selectUsualPresets(sortedLocalizedPresets, usualPresetIds),
		[sortedLocalizedPresets, usualPresetIds],
	);

	const logTask = (taskId: string) =>
		logPreset(
			{ presetId: taskId },
			undefined,
			() => setLastPressedTaskId(taskId),
			() => setLastPressedTaskId((current) => (current === taskId ? null : current)),
		);

	const handleTaskClick = (taskId: string) => {
		if (lastPressedTaskId === taskId) {
			setPendingTaskId(taskId);
			setConfirmDialogOpen(true);
		} else {
			logTask(taskId);
		}
	};

	const handleConfirmLog = () => {
		if (pendingTaskId) {
			const taskId = pendingTaskId;
			logTask(taskId);
		}
		setConfirmDialogOpen(false);
		setPendingTaskId(null);
	};

	const handleCancelLog = () => {
		setConfirmDialogOpen(false);
		setPendingTaskId(null);
	};

	const handleLogTimed = async (label: string, bucket: DurationKey): Promise<boolean> => {
		if (label.trim().length < 2) {
			return false;
		}

		return new Promise<boolean>((resolve) => {
			createLogMutation.mutate(
				{
					householdId,
					type: "timed",
					bucket,
					description: label.trim(),
				},
				{
					onSuccess: () => resolve(true),
					onError: () => resolve(false),
				},
			);
		});
	};

	const handleToggleEditMode = () => {
		setIsEditMode((previous) => !previous);
		setConfirmDialogOpen(false);
		setPendingTaskId(null);
		setOneOffModalOpen(false);
		setAddModalOpen(false);
	};

	const ownActionsRow = canManagePresets && !isEditMode;

	return (
		<>
			<Card
				id={QUICK_LOG_ANCHOR}
				className={cn(
					"relative scroll-mt-4 overflow-hidden transition-colors",
					isEditMode ? "border-primary/60" : null,
				)}
			>
				{isEditMode ? (
					<div className="pointer-events-none absolute inset-0 rounded-xl border border-transparent animate-edit-border-pulse" />
				) : null}
				<CardHeader className="space-y-1">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex h-9 items-center gap-2">
							<CardTitle className="whitespace-nowrap text-xl">{t("Quick log")}</CardTitle>
							{/* Rendered only in edit mode so the hidden chip never takes room from the header actions. Below
							    400px the row can't also fit Add and Done, which already show the mode. */}
							{isEditMode ? (
								<Badge
									variant="secondary"
									className="h-5 px-2 text-[10px] uppercase tracking-wide motion-safe:animate-in motion-safe:fade-in max-[399px]:hidden"
								>
									<span className="text-rainbow-smooth animate-edit-mode-rainbow-pulse [text-shadow:0_0_10px_rgba(255,255,255,0.15)]">
										{t("Edit mode")}
									</span>
								</Badge>
							) : null}
						</div>
						{/* With the pencil too, a phone row can't fit every badge state, so the actions take their own row
						    under the title rather than wrapping whenever the badge flashes a gain. The badge leads at the
						    left and the buttons hold the right edge, so a "+N" flash grows into the gap and moves nothing.
						    Edit mode has no badge and fits beside the title. */}
						<div
							className={cn(
								"ml-auto flex items-center gap-1 sm:gap-1.5",
								ownActionsRow ? "max-sm:ml-0 max-sm:w-full" : null,
							)}
						>
							{isEditMode ? null : headerAction}
							{/* Phones show a short label; the accessible name keeps the full action. */}
							<Button
								type="button"
								variant="outline"
								aria-label={isEditMode ? t("Add to quick log") : t("Log one-off task")}
								onClick={() => (isEditMode ? setAddModalOpen(true) : setOneOffModalOpen(true))}
								disabled={disabled}
								className={cn(
									"gap-1 bg-transparent px-2.5 shadow-none sm:gap-1.5 sm:px-3",
									ownActionsRow ? "max-sm:ml-auto" : null,
								)}
							>
								<PlusIcon aria-hidden="true" />
								<span className="sm:hidden">{isEditMode ? t("Add") : t("One-off")}</span>
								<span className="max-sm:hidden">{isEditMode ? t("Add to quick log") : t("Log one-off task")}</span>
							</Button>
							{/* One element for both states, so focus stays on it when edit mode opens or closes. */}
							{canManagePresets ? (
								<Button
									type="button"
									variant={isEditMode ? "default" : "ghost"}
									size={isEditMode ? "default" : "icon"}
									aria-label={isEditMode ? undefined : t("Manage quick log")}
									onClick={handleToggleEditMode}
									className={isEditMode ? "px-3 sm:px-4" : undefined}
								>
									{isEditMode ? t("Done") : <PencilIcon className="h-4 w-4" />}
								</Button>
							) : null}
						</div>
					</div>
					<CardDescription className="min-h-5 leading-5">
						{isEditMode ? (
							<>
								<span className="max-sm:hidden">
									{t("Drag the handle to reorder. Click a task to edit or delete it.")}
								</span>
								<span className="sm:hidden">{t("Drag the handle to reorder. Tap a task to edit it.")}</span>
							</>
						) : (
							t("Log work in one tap. Taps count towards matching listed tasks.")
						)}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					{isEditMode ? (
						<PresetActionsManager createModalOpen={addModalOpen} onCreateModalOpenChange={setAddModalOpen} />
					) : (
						<>
							<TaskSearchBar searchQuery={searchQuery} onSearchChange={setSearchQuery} />
							<TaskGrid
								presetOptions={sortedLocalizedPresets}
								filteredPresets={filteredPresets}
								usualPresets={usualPresets}
								isFiltering={isFiltering}
								expanded={phoneListExpanded}
								onExpandedChange={setPhoneListExpanded}
								disabled={disabled}
								onTaskClick={handleTaskClick}
							/>
						</>
					)}
				</CardContent>
			</Card>
			{isEditMode ? null : (
				<>
					<OneOffTaskModal
						open={oneOffModalOpen}
						onClose={() => setOneOffModalOpen(false)}
						defaultBucket={defaultBucket}
						disabled={disabled || createLogMutation.isPending}
						isPending={createLogMutation.isPending}
						onSubmit={handleLogTimed}
					/>
					<TaskConfirmationDialog
						open={confirmDialogOpen}
						onOpenChange={setConfirmDialogOpen}
						onConfirm={handleConfirmLog}
						onCancel={handleCancelLog}
					/>
				</>
			)}
		</>
	);
};
