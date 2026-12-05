import { AddTileIcon, addTileClassName } from "@/components/TaskCardParts";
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
				<Button variant="outline" className={addTileClassName} onClick={onOneOffClick} disabled={disabled}>
					<AddTileIcon />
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
