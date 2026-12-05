import { PlusIcon } from "lucide-react";

import { TaskButton } from "@/components/task-actions/TaskButton";
import type { PresetOption } from "@/components/task-actions/types";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/lib/i18nClient";

type TaskGridProps = {
	presetOptions: PresetOption[];
	filteredPresets: PresetOption[];
	disabled: boolean;
	onTaskClick: (taskId: string) => void;
	onOneOffClick: () => void;
	isEditMode?: boolean;
	onTaskEdit?: (taskId: string) => void;
	onTaskDelete?: (taskId: string) => void;
	canDeleteTask?: (taskId: string) => boolean;
};

export const TaskGrid = ({
	presetOptions,
	filteredPresets,
	disabled,
	onTaskClick,
	onOneOffClick,
	isEditMode = false,
	onTaskEdit,
	onTaskDelete,
	canDeleteTask,
}: TaskGridProps) => {
	const { t } = useTranslation();
	const hasNoSavedTasks = presetOptions.length === 0;
	const hasNoMatchingTasks = !hasNoSavedTasks && filteredPresets.length === 0;

	return (
		<div>
			<div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
				<Button
					variant="outline"
					className="group flex h-auto min-h-14 w-full items-center justify-start gap-3 rounded-xl border-dashed border-primary/40 bg-gradient-to-br from-primary/10 via-background to-background px-3 py-2.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary hover:from-primary/15 hover:shadow-md"
					onClick={onOneOffClick}
					disabled={disabled}
				>
					<span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white transition-colors group-hover:bg-white/90">
						<PlusIcon className="h-5 w-5 text-black" />
					</span>
					<span className="truncate font-semibold">{isEditMode ? t("Add to quick log") : t("Log one-off task")}</span>
				</Button>
				{hasNoSavedTasks || hasNoMatchingTasks
					? null
					: filteredPresets.map((task) => (
							<TaskButton
								key={task.id}
								id={task.id}
								label={task.label}
								bucket={task.bucket}
								iconKey={task.iconKey}
								color={task.color}
								disabled={disabled}
								onClick={onTaskClick}
								isEditMode={isEditMode}
								onEdit={onTaskEdit}
								onDelete={onTaskDelete}
								canDelete={canDeleteTask?.(task.id) ?? false}
							/>
						))}
			</div>
			{hasNoSavedTasks ? <p className="pt-4 text-xs text-muted-foreground">{t("No saved tasks yet.")}</p> : null}
			{hasNoMatchingTasks ? (
				<p className="pt-4 text-xs text-muted-foreground">{t("No tasks match that search.")}</p>
			) : null}
		</div>
	);
};
