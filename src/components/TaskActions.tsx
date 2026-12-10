"use client";

import type { ReactNode } from "react";

import { TaskActionsProvider } from "@/components/task-actions/Context";
import { PresetActionsCard } from "@/components/task-actions/PresetActionsCard";
import type { PresetSummary } from "@/components/task-actions/types";

type TaskActionsProps = {
	householdId: string;
	presets: PresetSummary[];
	currentUserId: string;
	currentUserRole: "DICTATOR" | "APPROVER" | "DOER";
	/** Shown in the Quick log header outside edit mode. */
	headerAction?: ReactNode;
	/** The viewer's most-logged Quick log items lately, for the phone's "Your usual" section. */
	usualPresetIds?: string[];
};

export const TaskActions = ({
	householdId,
	presets,
	currentUserId,
	currentUserRole,
	headerAction,
	usualPresetIds,
}: TaskActionsProps) => {
	return (
		<TaskActionsProvider
			householdId={householdId}
			presets={presets}
			currentUserId={currentUserId}
			currentUserRole={currentUserRole}
		>
			<div className="grid gap-4">
				<PresetActionsCard headerAction={headerAction} usualPresetIds={usualPresetIds} />
			</div>
		</TaskActionsProvider>
	);
};
