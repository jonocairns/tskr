"use client";

import { skipToken } from "@tanstack/react-query";
import { useId, useState } from "react";
import { PerformedAtField, usePerformedAtInput } from "@/components/PerformedAtField";
import { useTaskActions } from "@/components/task-actions/Context";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/Button";
import { Label } from "@/components/ui/Label";
import { type DateFormat, formatDate, formatDateTime, type TimeFormat } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import { trpc } from "@/lib/trpc/react";

export const LateQuickLogDialog = ({
	householdId,
	userId,
	tasks,
	timeZone,
	dateFormat,
	timeFormat,
	disabled,
	onClose,
}: {
	householdId: string;
	userId: string;
	tasks: { id: string; label: string }[];
	timeZone: string;
	dateFormat: DateFormat;
	timeFormat: TimeFormat;
	disabled: boolean;
	onClose: () => void;
}) => {
	const { t } = useTranslation();
	const { logPreset } = useTaskActions();
	const id = useId();
	const [presetId, setPresetId] = useState("");
	const { performedAt, fieldProps } = usePerformedAtInput(timeZone);
	const [selection, setSelection] = useState<string | null>(null);
	const [matchChanged, setMatchChanged] = useState(false);
	const lookup = trpc.logs.lateQuickLogMatches.useQuery(
		presetId && performedAt ? { householdId, presetId, performedAt } : skipToken,
		{ retry: false, staleTime: 0, refetchOnReconnect: false },
	);
	const matches = lookup.data?.matches ?? [];
	const defaultSelection = lookup.data?.chooseMatch ? "" : matches[0] ? `task:${matches[0].id}` : "extra";
	const selected = selection ?? defaultSelection;
	const target = matches.find((match) => `task:${match.id}` === selected);
	const canLog = !matchChanged && lookup.isSuccess && !lookup.isFetching && Boolean(target || selected === "extra");
	const resetSelection = () => {
		setSelection(null);
		setMatchChanged(false);
	};
	const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
	const matchLabels = matches.map((match) => {
		const assignee = !match.assigneeId
			? t("Open")
			: match.assigneeId === userId
				? t("Yours")
				: (match.assigneeName ?? t("Unknown"));
		return match.displayAt
			? `${assignee} · ${formatDateTime(match.displayAt, { timeZone, dateFormat, timeFormat })}`
			: assignee;
	});
	const labelCounts = new Map<string, number>();
	for (const label of matchLabels) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
	const matchOptions = matches.map(({ id, occurrenceDate }, index) => {
		const label = matchLabels[index];
		const date =
			occurrenceDate && (labelCounts.get(label) ?? 0) > 1
				? t("Series date {{date}}", { date: formatDate(occurrenceDate, { timeZone: "UTC", dateFormat }) })
				: null;
		return { id, label: date ? `${label} · ${date}` : label };
	});
	const numberedOptions = new Set(matchOptions.map(({ label }) => label)).size !== matchOptions.length;

	return (
		<AlertDialog
			open
			onOpenChange={(open) => {
				if (!open && !disabled) onClose();
			}}
		>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{t("Did it earlier")}</AlertDialogTitle>
					<AlertDialogDescription>{t("Log a Quick log task you did earlier.")}</AlertDialogDescription>
				</AlertDialogHeader>
				<form
					className="space-y-4"
					onSubmit={(event) => {
						event.preventDefault();
						if (!performedAt || !canLog || disabled) return;
						const match = target
							? {
									id: target.id,
									assigneeId: target.assigneeId,
									displayAt: target.displayAt,
									occurrenceDate: target.occurrenceDate,
								}
							: null;
						logPreset(
							{ presetId, performedAt, ...(match ? { expectedTarget: match } : { assignedTaskId: null }) },
							undefined,
							{
								onLogged: onClose,
								onMatchChanged: () => {
									setMatchChanged(true);
									setSelection("");
								},
							},
						);
					}}
				>
					<div className="space-y-1.5">
						<Label htmlFor={`${id}-task`}>{t("Task")}</Label>
						<select
							id={`${id}-task`}
							className={selectClass}
							value={presetId}
							disabled={disabled}
							required
							onChange={(event) => {
								setPresetId(event.target.value);
								resetSelection();
							}}
						>
							<option value="" disabled>
								{t("Choose a task")}
							</option>
							{tasks.map((task) => (
								<option key={task.id} value={task.id}>
									{task.label}
								</option>
							))}
						</select>
					</div>
					<PerformedAtField
						{...fieldProps}
						disabled={disabled}
						onChange={(value) => {
							fieldProps.onChange(value);
							resetSelection();
						}}
					/>
					{lookup.isFetching ? (
						<p role="status" className="text-sm text-muted-foreground">
							{t("Finding matching tasks…")}
						</p>
					) : null}
					{lookup.isError ? (
						<p role="alert" className="text-sm text-destructive">
							{lookup.error.message}
						</p>
					) : null}
					{matchChanged ? (
						<p role="alert" className="text-sm text-destructive">
							{t("The matching task changed. Refresh the matches and review them before logging.")}
						</p>
					) : null}
					{!matchChanged && lookup.isSuccess && (matches.length > 0 || selection !== null) ? (
						<div className="space-y-1.5">
							<Label htmlFor={`${id}-match`}>{t("Count towards")}</Label>
							<select
								id={`${id}-match`}
								className={selectClass}
								value={target || selected === "extra" ? selected : ""}
								disabled={disabled || lookup.isFetching}
								onChange={(event) => setSelection(event.target.value)}
								required
							>
								<option value="" disabled>
									{t("Choose a matching task")}
								</option>
								{matchOptions.map(({ id, label }, index) => (
									<option key={id} value={`task:${id}`}>
										{numberedOptions ? t("{{number}}. {{label}}", { number: index + 1, label }) : label}
									</option>
								))}
								<option value="extra">{t("Log as extra work")}</option>
							</select>
						</div>
					) : null}
					{!matchChanged && lookup.isSuccess && !matches.length && selection !== "" ? (
						<p className="text-sm text-muted-foreground">
							{t("No matching task at that time. This will be logged as extra work.")}
						</p>
					) : null}
					<AlertDialogFooter>
						<AlertDialogCancel disabled={disabled}>{t("Cancel")}</AlertDialogCancel>
						{matchChanged ? (
							<Button
								type="button"
								variant="secondary"
								disabled={disabled || lookup.isFetching}
								onClick={() => {
									void lookup.refetch().then(({ isSuccess }) => {
										if (isSuccess) setMatchChanged(false);
									});
								}}
							>
								{t("Refresh match")}
							</Button>
						) : null}
						<Button type="submit" disabled={disabled || !canLog}>
							{t("Log task")}
						</Button>
					</AlertDialogFooter>
				</form>
			</AlertDialogContent>
		</AlertDialog>
	);
};
