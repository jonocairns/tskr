"use client";

import { skipToken } from "@tanstack/react-query";
import { CheckIcon, ClockIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PerformedAtField, usePerformedAtInput } from "@/components/PerformedAtField";
import { SaveToQuickLogButton } from "@/components/SaveToQuickLogButton";
import { TaskTimingDetails } from "@/components/TaskTimingDetails";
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
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Progress } from "@/components/ui/Progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/Table";
import { LOG_UNDO_DURATION_MS, useLogUndo } from "@/hooks/useLogUndo";
import { useRelativeWhen } from "@/hooks/useRelativeWhen";
import { useToast } from "@/hooks/useToast";
import { getErrorMessage } from "@/lib/appErrors";
import { formatCadenceInterval, getBucketLabels } from "@/lib/assignedTasksCadence";
import { type DateFormat, formatDateTime, type TimeFormat } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import type { DurationKey } from "@/lib/points";
import { getTodoTaskAnchor } from "@/lib/tasks/href";
import { trpc } from "@/lib/trpc/react";

export type AssignedTaskEntry = {
	id: string;
	group: "mine" | "open" | "others";
	assignedToOther: boolean;
	assigneeId: string | null;
	assigneeLabel: string | null;
	state: "available" | "awaitingApproval";
	pendingCompleters: Array<string | null>;
	presetId: string;
	ownsListOnlyItem: boolean;
	label: string;
	bucket: DurationKey;
	points: number;
	assignedAt: string;
	cadenceTarget: number;
	cadenceIntervalMinutes: number;
	isRecurring: boolean;
	progress: number;
	completedLastCycle: boolean;
	lastCompletedAt: string | null;
	nextResetAt: string | null;
	intendedAt?: string | null;
	dueAt?: string | null;
	isScheduled?: boolean;
};

type Props = {
	householdId: string;
	entries: AssignedTaskEntry[];
	timeZone: string;
	dateFormat: DateFormat;
	timeFormat: TimeFormat;
	collapseOthers?: boolean;
	mineLabel?: string;
	canSaveToQuickLog?: boolean;
	showTimingDetails?: boolean;
	hiddenOwnTasks?: { id: string; label: string; canLogEarlier: boolean }[];
};

type LateEntry = Pick<AssignedTaskEntry, "id" | "label">;

export const AssignedTaskTable = ({
	householdId,
	entries,
	timeZone,
	dateFormat,
	timeFormat,
	collapseOthers = true,
	mineLabel,
	canSaveToQuickLog = false,
	showTimingDetails = false,
	hiddenOwnTasks = [],
}: Props) => {
	const router = useRouter();
	const { toast } = useToast();
	const { t } = useTranslation();
	const undoAction = useLogUndo();
	// Keep the last entry rendered while the dialog animates closed.
	const [confirmEntry, setConfirmEntry] = useState<AssignedTaskEntry | null>(null);
	const [confirmOpen, setConfirmOpen] = useState(false);
	const [lateEntry, setLateEntry] = useState<LateEntry | null>(null);
	const { performedAt, fieldProps, reset: resetPerformedAt } = usePerformedAtInput(timeZone);
	const lateInput = lateEntry && performedAt ? { householdId, id: lateEntry.id, performedAt } : null;
	const latePreview = trpc.assignedTasks.previewLateCompletion.useQuery(lateInput ?? skipToken, {
		retry: false,
		staleTime: 0,
	});
	const bucketLabels = getBucketLabels(t);
	const formatWhen = useRelativeWhen({ timeZone, dateFormat, timeFormat });
	const [isMobile, setIsMobile] = useState(false);

	useEffect(() => {
		const checkMobile = () => setIsMobile(window.innerWidth < 640);
		checkMobile();
		window.addEventListener("resize", checkMobile);
		return () => window.removeEventListener("resize", checkMobile);
	}, []);

	const completeMutation = trpc.assignedTasks.complete.useMutation({
		onSuccess: (result) => {
			setLateEntry(null);
			const isPendingApproval = result.entry.status === "PENDING";
			toast({
				title: isPendingApproval ? t("Submitted for approval") : t("Task completed"),
				description: isPendingApproval
					? t("Completion logged and waiting on approval.")
					: t("Completion logged and points added."),
				variant: isPendingApproval ? "warning" : "success",
				duration: LOG_UNDO_DURATION_MS,
				action: undoAction(result.entry.id),
			});
			router.refresh();
		},
		onError: (error, input) => {
			if (!input?.performedAt) {
				toast({
					title: t("Unable to complete task"),
					description: error.message ?? t("Please try again."),
					variant: "destructive",
				});
				if (error.data?.code === "BAD_REQUEST") router.refresh();
			}
		},
	});

	const handleComplete = (taskId: string) => {
		completeMutation.mutate({ householdId, id: taskId });
	};

	const openLateDialog = (entry: LateEntry) => {
		completeMutation.reset();
		resetPerformedAt();
		setLateEntry(entry);
	};

	const isPending = completeMutation.isPending;
	const lateError = completeMutation.error ?? latePreview.error;
	const lateTarget =
		lateInput && latePreview.isSuccess && !latePreview.isFetching && !lateError ? latePreview.data : null;

	// Someone else's task asks first, since the points go to whoever completes it.
	const requestComplete = (entry: AssignedTaskEntry) => {
		if (entry.assignedToOther) {
			setConfirmEntry(entry);
			setConfirmOpen(true);
		} else {
			handleComplete(entry.id);
		}
	};

	const renderEntries = (groupEntries: AssignedTaskEntry[]) => (
		// Fixed widths keep every group's columns aligned; the task column takes what is left.
		<Table className="table-fixed">
			<TableHeader>
				<TableRow>
					<TableHead>{t("Task")}</TableHead>
					<TableHead className="w-20 text-right sm:hidden">{t("Progress")}</TableHead>
					<TableHead className="hidden w-32 sm:table-cell lg:w-40">{t("Progress")}</TableHead>
					<TableHead className="hidden w-48 sm:table-cell lg:w-56">{t("Cadence")}</TableHead>
					<TableHead className="w-24 text-right sm:w-40">{t("Actions")}</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{groupEntries.map((entry) => {
					const target = Math.max(entry.cadenceTarget, 1);
					const progressValue = Math.min(100, Math.round((entry.progress / target) * 100));
					const bgStyle = {
						backgroundImage: `linear-gradient(to right, rgb(255 255 255 / 0.05) ${progressValue}%, transparent ${progressValue}%)`,
					};
					return (
						<TableRow id={getTodoTaskAnchor(entry.id)} key={entry.id} style={isMobile ? bgStyle : undefined}>
							<TableCell className="break-words">
								<div className="flex flex-col gap-1">
									<span className="font-semibold">{entry.label}</span>
									{entry.group === "others" ? (
										<span className="text-xs text-muted-foreground">
											{t("Assigned to {{name}}", { name: entry.assigneeLabel ?? t("Unknown") })}
										</span>
									) : null}
									{entry.state === "awaitingApproval" ? (
										<span className="text-sm text-muted-foreground">
											{t("Awaiting approval, done by {{names}}", {
												names: entry.pendingCompleters.map((name) => name ?? t("Someone")).join(", "),
											})}
										</span>
									) : null}
									{entry.completedLastCycle ? (
										<Badge variant="secondary" className="w-fit">
											{t("Completed last cycle")}
										</Badge>
									) : null}
									<span className="text-xs text-muted-foreground">
										{t("{{count}} pts", { count: entry.points })} - {bucketLabels[entry.bucket]}
									</span>
									{entry.lastCompletedAt ? (
										<span className="text-xs text-muted-foreground">
											{t("Last completed {{date}}", {
												date: formatDateTime(entry.lastCompletedAt, { timeZone, dateFormat, timeFormat }),
											})}
										</span>
									) : null}
									{entry.nextResetAt ? (
										<span className="text-xs text-muted-foreground">
											{t("Resets {{when}}", { when: formatWhen(entry.nextResetAt) })}
										</span>
									) : null}
									{entry.intendedAt ? (
										<span className="text-xs text-muted-foreground">
											{t("Planned {{when}}", { when: formatWhen(entry.intendedAt) })}
										</span>
									) : null}
									{entry.dueAt ? (
										<span className="text-xs text-muted-foreground">
											{t("Due {{when}}", { when: formatWhen(entry.dueAt) })}
										</span>
									) : null}
									{showTimingDetails && (canSaveToQuickLog || (entry.assigneeId && !entry.assignedToOther)) ? (
										<TaskTimingDetails
											householdId={householdId}
											id={entry.id}
											label={entry.label}
											points={entry.points}
											onComplete={entry.state === "available" ? () => requestComplete(entry) : undefined}
											{...{ dateFormat, timeFormat }}
										/>
									) : null}
									{canSaveToQuickLog && entry.ownsListOnlyItem ? (
										<SaveToQuickLogButton householdId={householdId} presetId={entry.presetId} />
									) : null}
								</div>
							</TableCell>
							<TableCell className="text-right text-sm text-muted-foreground sm:hidden">
								{entry.progress}/{entry.cadenceTarget}
							</TableCell>
							<TableCell className="hidden sm:table-cell">
								<div className="space-y-2">
									<div className="flex items-center justify-between text-xs text-muted-foreground">
										<span>
											{entry.progress}/{entry.cadenceTarget}
										</span>
										<span>{progressValue}%</span>
									</div>
									<Progress value={progressValue} />
								</div>
							</TableCell>
							<TableCell className="hidden sm:table-cell">
								<div className="flex flex-wrap items-center gap-2 text-sm">
									<Badge variant="secondary">
										{entry.isScheduled ? t("Calendar schedule") : entry.isRecurring ? t("Recurring") : t("One-off")}
									</Badge>
									<span className="text-muted-foreground">
										{entry.isRecurring || entry.isScheduled
											? formatCadenceInterval(entry.cadenceIntervalMinutes, t)
											: t("None")}
									</span>
								</div>
							</TableCell>
							<TableCell className="whitespace-nowrap text-right">
								<Button
									type="button"
									variant="ghost"
									size="icon"
									className="size-8"
									disabled={isPending}
									title={t("Did it earlier")}
									aria-label={t("Did {{task}} earlier", { task: entry.label })}
									onClick={() => openLateDialog(entry)}
								>
									<ClockIcon />
								</Button>
								{entry.state === "available" ? (
									<Button
										type="button"
										size="sm"
										disabled={isPending}
										aria-label={t("Complete {{task}}", { task: entry.label })}
										onClick={() => requestComplete(entry)}
									>
										<CheckIcon className="h-4 w-4 sm:mr-2" />
										<span className="hidden sm:inline">{t("Complete")}</span>
									</Button>
								) : null}
							</TableCell>
						</TableRow>
					);
				})}
			</TableBody>
		</Table>
	);
	const groups = [
		{ key: "mine", label: mineLabel ?? t("Yours") },
		{ key: "open", label: t("Open") },
		{ key: "others", label: t("Everyone else's") },
	];

	return (
		<div className="space-y-4">
			{hiddenOwnTasks.length ? (
				<details className="space-y-2 text-sm">
					<summary className="w-fit cursor-pointer font-medium">{t("My scheduled tasks")}</summary>
					<ul>
						{hiddenOwnTasks.map(({ id, label, canLogEarlier }) => (
							<li key={id} className="flex flex-wrap items-center gap-2">
								{label}
								<TaskTimingDetails {...{ householdId, id, label, dateFormat, timeFormat }} />
								{canLogEarlier ? (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										disabled={isPending}
										aria-label={t("Did {{task}} earlier", { task: label })}
										onClick={() => openLateDialog({ id, label })}
									>
										<ClockIcon />
										{t("Did it earlier")}
									</Button>
								) : null}
							</li>
						))}
					</ul>
				</details>
			) : null}
			{entries.length === 0 ? (
				<p className="text-sm text-muted-foreground">{t("No tasks to do right now.")}</p>
			) : (
				groups.map((group) => {
					const groupEntries = entries.filter((entry) => entry.group === group.key);
					if (groupEntries.length === 0) return null;
					return collapseOthers && group.key === "others" && groupEntries.length > 5 ? (
						<details key={group.key} className="space-y-2">
							<summary className="cursor-pointer font-semibold">{group.label}</summary>
							<div className="overflow-x-auto">{renderEntries(groupEntries)}</div>
						</details>
					) : (
						<section key={group.key} className="space-y-2">
							<h3 className="font-semibold">{group.label}</h3>
							<div className="overflow-x-auto">{renderEntries(groupEntries)}</div>
						</section>
					);
				})
			)}
			<AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Complete someone else's task?")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("Complete {{task}}, assigned to {{name}}? You will receive the points.", {
								task: confirmEntry?.label,
								name: confirmEntry?.assigneeLabel ?? t("Unknown"),
							})}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
						<AlertDialogAction
							disabled={isPending}
							onClick={() => {
								if (confirmEntry) handleComplete(confirmEntry.id);
							}}
						>
							{t("Complete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
			<AlertDialog
				open={Boolean(lateEntry)}
				onOpenChange={(open) => {
					if (!open && !isPending) setLateEntry(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Did it earlier")}</AlertDialogTitle>
						<AlertDialogDescription>{lateEntry?.label}</AlertDialogDescription>
					</AlertDialogHeader>
					<form
						className="space-y-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (lateInput && lateTarget && !isPending) {
								const { id, assigneeId, displayAt } = lateTarget;
								completeMutation.mutate({ ...lateInput, expectedTarget: { id, assigneeId, displayAt } });
							}
						}}
					>
						<PerformedAtField
							{...fieldProps}
							disabled={isPending}
							onChange={(value) => {
								completeMutation.reset();
								fieldProps.onChange(value);
							}}
						/>
						{lateInput && latePreview.isFetching ? (
							<p role="status" className="text-sm text-muted-foreground">
								{t("Finding matching task…")}
							</p>
						) : null}
						{lateInput && lateTarget ? (
							<div role="status" className="rounded-md border border-border p-3 text-sm">
								<p className="font-medium">
									{t("Counts towards {{date}}", {
										date: formatDateTime(lateTarget.displayAt ?? lateInput.performedAt, {
											timeZone,
											dateFormat,
											timeFormat,
										}),
									})}
								</p>
								<p className="text-muted-foreground">
									{lateTarget.assigneeId
										? t("Assigned to {{name}}", { name: lateTarget.assigneeName ?? t("Unknown") })
										: t("Open")}
								</p>
							</div>
						) : null}
						{lateError ? (
							<p role="alert" className="text-sm text-destructive">
								{getErrorMessage(lateError, t)}
							</p>
						) : null}
						<AlertDialogFooter>
							<AlertDialogCancel disabled={isPending}>{t("Cancel")}</AlertDialogCancel>
							{lateInput && lateError ? (
								<Button
									type="button"
									variant="secondary"
									disabled={isPending || latePreview.isFetching}
									onClick={() => {
										completeMutation.reset();
										void latePreview.refetch();
									}}
								>
									{t("Refresh match")}
								</Button>
							) : null}
							<Button type="submit" disabled={!lateTarget || isPending}>
								{t("Complete")}
							</Button>
						</AlertDialogFooter>
					</form>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
};
