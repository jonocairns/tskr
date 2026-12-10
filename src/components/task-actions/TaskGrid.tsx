import { ChevronDownIcon } from "lucide-react";
import { useId } from "react";

import { TaskButton } from "@/components/task-actions/TaskButton";
import type { PresetOption } from "@/components/task-actions/types";
import { QUICK_LOG_PHONE_LIMIT } from "@/components/task-actions/utils";
import { useTranslation } from "@/lib/i18nClient";
import { cn } from "@/lib/utils";

type TaskGridProps = {
	presetOptions: PresetOption[];
	filteredPresets: PresetOption[];
	usualPresets: PresetOption[];
	isFiltering: boolean;
	expanded: boolean;
	onExpandedChange: (expanded: boolean) => void;
	disabled: boolean;
	onTaskClick: (taskId: string) => void;
};

const SectionLabel = ({ label, hint }: { label: string; hint?: string }) => (
	<div className="flex items-baseline justify-between gap-2 text-xs sm:hidden">
		<p className="font-medium text-muted-foreground">{label}</p>
		{hint ? <p className="text-muted-foreground/80">{hint}</p> : null}
	</div>
);

// Desktop shows every task as name-width buttons. Phones collapse a long list to the
// user's usual tasks (or the first few in saved order), with an in-place disclosure.
export const TaskGrid = ({
	presetOptions,
	filteredPresets,
	usualPresets,
	isFiltering,
	expanded,
	onExpandedChange,
	disabled,
	onTaskClick,
}: TaskGridProps) => {
	const { t } = useTranslation();
	const listId = useId();
	const hasNoSavedTasks = presetOptions.length === 0;
	const hasNoMatchingTasks = !hasNoSavedTasks && filteredPresets.length === 0;
	const canCollapse = !isFiltering && presetOptions.length > QUICK_LOG_PHONE_LIMIT;
	const showUsual = canCollapse && usualPresets.length > 0;
	const isCollapsed = canCollapse && !expanded;

	const renderTile = (task: PresetOption, className?: string) => (
		<li key={task.id} className={cn("max-sm:border-b max-sm:border-border sm:max-w-full", className)}>
			<TaskButton
				id={task.id}
				label={task.label}
				bucket={task.bucket}
				iconKey={task.iconKey}
				disabled={disabled}
				onClick={onTaskClick}
			/>
		</li>
	);
	// Phones: a divided list (top rule on the list, a rule under each row, so rows hidden while collapsed leave no
	// double line). Desktop: wrapping name-width buttons.
	const listClassName = "flex flex-col max-sm:border-t max-sm:border-border sm:flex-row sm:flex-wrap sm:gap-2";

	if (hasNoSavedTasks) {
		return <p className="text-xs text-muted-foreground">{t("No saved tasks yet.")}</p>;
	}
	if (hasNoMatchingTasks) {
		return <p className="text-xs text-muted-foreground">{t("No tasks match that search.")}</p>;
	}

	return (
		<div className="space-y-4">
			{showUsual ? (
				<section aria-label={t("Your usual")} className="space-y-2 sm:hidden">
					<SectionLabel label={t("Your usual")} hint={t("from your last 30 days")} />
					<ul className={listClassName}>{usualPresets.map((task) => renderTile(task))}</ul>
				</section>
			) : null}
			<div id={listId} className={cn("space-y-2", showUsual && isCollapsed ? "max-sm:hidden" : null)}>
				{showUsual ? <SectionLabel label={t("All tasks")} hint={String(presetOptions.length)} /> : null}
				<ul className={listClassName}>
					{filteredPresets.map((task, index) =>
						// Without usual tasks, a collapsed phone list shows the first few in saved order.
						renderTile(task, !showUsual && isCollapsed && index >= QUICK_LOG_PHONE_LIMIT ? "max-sm:hidden" : undefined),
					)}
				</ul>
			</div>
			{canCollapse ? (
				<div className="flex justify-center sm:hidden">
					<button
						type="button"
						aria-expanded={expanded}
						aria-controls={listId}
						onClick={() => onExpandedChange(!expanded)}
						className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						{expanded ? t("Show fewer") : t("Show all {{count}} tasks", { count: presetOptions.length })}
						<ChevronDownIcon
							aria-hidden="true"
							className={cn(
								"h-4 w-4 transition-transform motion-reduce:transition-none",
								expanded ? "rotate-180" : null,
							)}
						/>
					</button>
				</div>
			) : null}
		</div>
	);
};
