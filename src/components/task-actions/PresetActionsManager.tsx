"use client";

import { useMemo, useRef } from "react";

import { useTaskActions } from "@/components/task-actions/Context";
import { PresetActionsDrawer } from "@/components/task-actions/PresetActionsDrawer";
import type { PresetTemplate } from "@/components/task-actions/types";
import { useLocalizedPresetOptions } from "@/components/task-actions/useLocalizedPresetOptions";
import { sortEditablePresets } from "@/components/task-actions/utils";
import { usePresetMutations } from "@/hooks/usePresetMutations";
import { useToast } from "@/hooks/useToast";
import { useTranslation } from "@/lib/i18nClient";
import { DURATION_BUCKETS, type DurationKey } from "@/lib/points";
import type { PresetIconKey } from "@/lib/presetIcons";

type PresetActionsManagerProps = {
	showListHeader?: boolean;
	createModalOpen: boolean;
	onCreateModalOpenChange: (open: boolean) => void;
};

export const PresetActionsManager = ({
	showListHeader = true,
	createModalOpen,
	onCreateModalOpenChange,
}: PresetActionsManagerProps) => {
	const {
		householdId,
		presetOptions,
		presetTemplates,
		customPresets,
		setCustomPresets,
		currentUserId,
		currentUserRole,
		disabled,
		defaultBucket,
		isPending,
		isPresetPending,
		startPresetTransition,
	} = useTaskActions();
	const { toast } = useToast();
	const { t } = useTranslation();
	const canManagePresets = currentUserRole !== "DOER";
	const canEditApprovalOverride = canManagePresets;
	const isPresetMutationPendingRef = useRef(false);

	const { createPresetMutation, updatePresetMutation, deletePresetMutation, reorderPresetMutation } =
		usePresetMutations({
			customPresets,
			setCustomPresetsAction: setCustomPresets,
		});

	const sortedEditablePresets = useMemo(() => {
		return sortEditablePresets(customPresets, currentUserId);
	}, [currentUserId, customPresets]);

	const { appliedTemplateKeys, presetDisplayLabels } = useLocalizedPresetOptions(presetOptions, t);
	const templatesByBucket = useMemo(() => {
		return DURATION_BUCKETS.map((bucket) => ({
			bucket,
			templates: presetTemplates.filter(
				(template) => template.bucket === bucket.key && !appliedTemplateKeys.has(template.key),
			),
		})).filter((group) => group.templates.length > 0);
	}, [appliedTemplateKeys, presetTemplates]);

	const runPresetMutation = async (mutation: () => Promise<unknown>, useTransition: boolean = true) => {
		if (isPresetMutationPendingRef.current) {
			return false;
		}

		isPresetMutationPendingRef.current = true;
		try {
			if (!useTransition) {
				try {
					await mutation();
					return true;
				} catch {
					return false;
				}
			}

			return await new Promise<boolean>((resolve) =>
				startPresetTransition(() => {
					void mutation()
						.then(() => resolve(true))
						.catch(() => resolve(false));
				}),
			);
		} finally {
			isPresetMutationPendingRef.current = false;
		}
	};

	const handleCreatePresetFromTemplate = async (
		template: PresetTemplate,
		isShared: boolean,
		approvalOverride?: "REQUIRE" | "SKIP" | null,
		iconKey?: PresetIconKey | null,
	) => {
		if (appliedTemplateKeys.has(template.key)) {
			return false;
		}

		const success = await runPresetMutation(() =>
			createPresetMutation.mutateAsync({
				householdId,
				label: template.label,
				bucket: template.bucket,
				templateKey: template.key,
				isShared,
				approvalOverride,
				iconKey,
			}),
		);
		if (success) {
			toast({
				title: t("Added to quick log"),
				description: t("Added to quick log."),
				variant: "success",
			});
		}
		return success;
	};

	const handleCreatePreset = async (
		label: string,
		bucket: DurationKey,
		isShared: boolean,
		approvalOverride?: "REQUIRE" | "SKIP" | null,
		iconKey?: PresetIconKey | null,
	): Promise<boolean> => {
		if (label.trim().length < 2) {
			return false;
		}

		return runPresetMutation(() =>
			createPresetMutation.mutateAsync({
				householdId,
				label: label.trim(),
				bucket,
				isShared,
				approvalOverride,
				iconKey,
			}),
		);
	};

	const handleUpdatePreset = async (
		presetId: string,
		label: string,
		bucket: DurationKey,
		isShared: boolean,
		approvalOverride?: "REQUIRE" | "SKIP" | null,
		iconKey?: PresetIconKey | null,
	): Promise<boolean> => {
		if (label.trim().length < 2) {
			return false;
		}

		return runPresetMutation(() =>
			updatePresetMutation.mutateAsync({
				householdId,
				id: presetId,
				label: label.trim(),
				bucket,
				isShared,
				approvalOverride,
				iconKey,
			}),
		);
	};

	const handleDeletePreset = async (presetId: string): Promise<boolean> => {
		return runPresetMutation(() => deletePresetMutation.mutateAsync({ householdId, id: presetId }));
	};

	const handleReorderPresets = async (orderedPresetIds: string[]): Promise<boolean> => {
		if (orderedPresetIds.length === 0) {
			return false;
		}

		return runPresetMutation(() => reorderPresetMutation.mutateAsync({ householdId, orderedPresetIds }), false);
	};

	return canManagePresets ? (
		<PresetActionsDrawer
			defaultBucket={defaultBucket}
			onCreatePreset={handleCreatePreset}
			onCreatePresetFromTemplate={handleCreatePresetFromTemplate}
			onUpdatePreset={handleUpdatePreset}
			onDeletePreset={handleDeletePreset}
			onReorderPresets={handleReorderPresets}
			templatesByBucket={templatesByBucket}
			disabled={disabled}
			isPending={isPending}
			isPresetPending={isPresetPending}
			sortedEditablePresets={sortedEditablePresets}
			presetDisplayLabels={presetDisplayLabels}
			currentUserId={currentUserId}
			canEditApprovalOverride={canEditApprovalOverride}
			canManagePresets={canManagePresets}
			allowOneOffMode={false}
			showListHeader={showListHeader}
			createModalOpen={createModalOpen}
			onCreateModalOpenChange={onCreateModalOpenChange}
		/>
	) : null;
};
