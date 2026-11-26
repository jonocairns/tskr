"use client";

import { skipToken } from "@tanstack/react-query";
import { useId, useState } from "react";
import { PerformedAtField } from "@/components/PerformedAtField";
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
import { type DateFormat, formatDateTime, type TimeFormat } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import { parsePerformedAtInput } from "@/lib/taskPerformedAt";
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
	onLog,
}: {
	householdId: string;
	userId: string;
	tasks: { id: string; label: string }[];
	timeZone: string;
	dateFormat: DateFormat;
	timeFormat: TimeFormat;
	disabled: boolean;
	onClose: () => void;
	onLog: (presetId: string, performedAt: Date, assignedTaskId: string | null) => void;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const [presetId, setPresetId] = useState("");
	const [local, setLocal] = useState("");
	const [selection, setSelection] = useState("");
	const performedAt = local ? parsePerformedAtInput(local, timeZone) : null;
	const lookup = trpc.logs.lateQuickLogMatches.useQuery(
		presetId && performedAt ? { householdId, presetId, performedAt } : skipToken,
		{ retry: false },
	);
	const matches = lookup.data?.matches ?? [];
	const defaultSelection = lookup.data?.chooseMatch ? "" : matches[0] ? `task:${matches[0].id}` : "extra";
	const selected = matches.length === 0 ? "extra" : selection || defaultSelection;
	const target = matches.find((match) => `task:${match.id}` === selected);
	const canLog = Boolean(lookup.data && !lookup.isFetching && !lookup.isError && (target || selected === "extra"));
	const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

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
						if (performedAt && canLog && !disabled) onLog(presetId, performedAt, target?.id ?? null);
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
								setSelection("");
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
						timeZone={timeZone}
						value={local}
						disabled={disabled}
						onChange={(value) => {
							setLocal(value);
							setSelection("");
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
					{matches.length > 0 && !lookup.isError ? (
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
								{matches.map((match) => {
									const assignee = !match.assigneeId
										? t("Open")
										: match.assigneeId === userId
											? t("Yours")
											: (match.assigneeName ?? t("Unknown"));
									return (
										<option key={match.id} value={`task:${match.id}`}>
											{match.displayAt
												? `${assignee} · ${formatDateTime(match.displayAt, { timeZone, dateFormat, timeFormat })}`
												: assignee}
										</option>
									);
								})}
								<option value="extra">{t("Log as extra work")}</option>
							</select>
						</div>
					) : null}
					{lookup.data && !matches.length && !lookup.isError ? (
						<p className="text-sm text-muted-foreground">
							{t("No matching task at that time. This will be logged as extra work.")}
						</p>
					) : null}
					<AlertDialogFooter>
						<AlertDialogCancel disabled={disabled}>{t("Cancel")}</AlertDialogCancel>
						<Button type="submit" disabled={disabled || !canLog}>
							{t("Log task")}
						</Button>
					</AlertDialogFooter>
				</form>
			</AlertDialogContent>
		</AlertDialog>
	);
};
