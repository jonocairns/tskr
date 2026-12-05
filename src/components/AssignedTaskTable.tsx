"use client";

import { CheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { PresetIconGlyph } from "@/components/task-actions/presetIcons";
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
import { Button } from "@/components/ui/Button";
import { useRelativeWhen } from "@/hooks/useRelativeWhen";
import { useToast } from "@/hooks/useToast";
import { formatCadenceInterval } from "@/lib/assignedTasksCadence";
import type { DateFormat, TimeFormat } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import type { DurationKey } from "@/lib/points";
import type { PresetIconKey } from "@/lib/presetIcons";
import { getTimeZoneDayNumber, resolveTimeZone } from "@/lib/timeZones";
import { trpc } from "@/lib/trpc/react";
import { cn } from "@/lib/utils";

export type AssignedTaskEntry = {
	id: string;
	group: "mine" | "open" | "others";
	assignedToOther: boolean;
	assigneeLabel: string | null;
	state: "available" | "awaitingApproval";
	pendingCompleters: Array<{ name: string | null; isViewer: boolean }>;
	presetId: string;
	label: string;
	iconKey: PresetIconKey | null;
	bucket: DurationKey;
	points: number;
	assignedAt: string;
	cadenceTarget: number;
	cadenceIntervalMinutes: number;
	isRecurring: boolean;
	progress: number;
	// The last household day of a multi-day cycle; daily and one-off tasks have none.
	dueOn: string | null;
	// Only sub-day legacy cycles show their reset time instead of a due day.
	nextResetAt: string | null;
};

// Dots stay readable up to a week's worth of completions; larger targets use a count.
const MAX_PROGRESS_DOTS = 7;

type Props = {
	householdId: string;
	entries: AssignedTaskEntry[];
	timeZone: string;
	dateFormat: DateFormat;
	timeFormat: TimeFormat;
	collapseOthers?: boolean;
	mineLabel?: string;
};

export const AssignedTaskTable = ({
	householdId,
	entries,
	timeZone,
	dateFormat,
	timeFormat,
	collapseOthers = true,
	mineLabel,
}: Props) => {
	const router = useRouter();
	const { toast } = useToast();
	const { t } = useTranslation();
	// Keep the last entry rendered while the dialog animates closed.
	const [confirmEntry, setConfirmEntry] = useState<AssignedTaskEntry | null>(null);
	const [confirmOpen, setConfirmOpen] = useState(false);
	const formatWhen = useRelativeWhen({ timeZone, dateFormat, timeFormat });
	const householdTimeZone = resolveTimeZone(timeZone);

	const completeMutation = trpc.assignedTasks.complete.useMutation({
		onSuccess: (result) => {
			const isPendingApproval = result.entry.status === "PENDING";
			toast({
				title: isPendingApproval ? t("Submitted for approval") : t("Task completed"),
				description: isPendingApproval
					? t("Completion logged and waiting on approval.")
					: t("Completion logged and points added."),
			});
			router.refresh();
		},
		onError: (error) => {
			toast({
				title: t("Unable to complete task"),
				description: error.message ?? t("Please try again."),
				variant: "destructive",
			});
			if (error.data?.code === "BAD_REQUEST") router.refresh();
		},
	});

	const handleComplete = (taskId: string) => {
		completeMutation.mutate({ householdId, id: taskId });
	};

	const isPending = completeMutation.isPending;

	const getFacts = (entry: AssignedTaskEntry) => {
		const facts: Array<{ key: string; content: ReactNode; className?: string }> = [];
		if (entry.state === "awaitingApproval") {
			facts.push({
				key: "awaiting",
				content: t("Awaiting approval"),
				className: "whitespace-nowrap font-medium text-foreground/80",
			});
		}
		if (entry.group === "others" && entry.assigneeLabel) {
			facts.push({ key: "assignee", content: entry.assigneeLabel });
		}
		if (entry.state === "awaitingApproval") {
			if (entry.pendingCompleters.length > 0) {
				const names = entry.pendingCompleters
					.map((completer) => (completer.isViewer ? t("you") : (completer.name ?? t("Someone"))))
					.join(", ");
				facts.push({ key: "completers", content: t("Done by {{names}}", { names }) });
			}
			return facts;
		}
		const target = Math.max(entry.cadenceTarget, 1);
		facts.push({
			key: "cadence",
			content: (
				<>
					{entry.isRecurring ? formatCadenceInterval(entry.cadenceIntervalMinutes, t) : t("One-off")}
					{target > 1 ? <ProgressDots progress={entry.progress} target={target} /> : null}
				</>
			),
			className: "gap-1.5 whitespace-nowrap",
		});
		if (entry.dueOn) {
			// Judge "today" with the same clock and zone as the text, so the colour never disagrees with the word.
			const isDueToday =
				getTimeZoneDayNumber(new Date(entry.dueOn), householdTimeZone) <=
				getTimeZoneDayNumber(new Date(), householdTimeZone);
			facts.push({
				key: "due",
				content: t("Due {{when}}", { when: formatWhen(entry.dueOn) }),
				className: cn("whitespace-nowrap", isDueToday && "font-medium text-amber-700 dark:text-amber-400"),
			});
		} else if (entry.nextResetAt) {
			facts.push({ key: "reset", content: t("Resets {{when}}", { when: formatWhen(entry.nextResetAt) }) });
		}
		return facts;
	};

	const renderEntries = (groupEntries: AssignedTaskEntry[]) => (
		<ul className="divide-y divide-border/70">
			{groupEntries.map((entry) => {
				const isAwaiting = entry.state === "awaitingApproval";
				return (
					<li key={entry.id} className="flex items-center gap-3 py-2.5">
						<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
							<PresetIconGlyph iconKey={entry.iconKey} className="h-5 w-5 text-foreground" />
						</span>
						<div className="min-w-0 flex-1">
							<p className={cn("break-words font-semibold", isAwaiting && "text-muted-foreground")}>{entry.label}</p>
							{/* Each fact carries a leading separator; the negative margin clips the one that starts a line. */}
							<div className="mt-0.5 overflow-hidden text-xs text-muted-foreground">
								<p className="-ml-3 flex flex-wrap items-center gap-y-0.5">
									{getFacts(entry).map((fact) => (
										<span
											key={fact.key}
											className={cn(
												// Names and "Done by" may be long, so facts wrap (even within an email) unless marked nowrap.
												"relative inline-flex min-w-0 items-center pl-3 wrap-anywhere before:absolute before:left-1 before:content-['·'_/_'']",
												fact.className,
											)}
										>
											{fact.content}
										</span>
									))}
								</p>
							</div>
						</div>
						<span className="shrink-0 text-sm font-semibold tabular-nums">
							<span aria-hidden="true">{t("+{{points}}", { points: entry.points })}</span>
							<span className="sr-only">{t("{{count}} points", { count: entry.points })}</span>
						</span>
						<div className="flex w-10 shrink-0 justify-end sm:w-[6.75rem]">
							{entry.state === "available" ? (
								// On phones the button is a 44px tap area around a 36px square that matches the icon tile.
								<Button
									type="button"
									variant="outline"
									disabled={isPending}
									className="group -mr-1 h-11 w-11 border-0 bg-transparent px-0 shadow-none hover:bg-transparent sm:mr-0 sm:h-8 sm:w-auto sm:border sm:bg-background sm:px-3 sm:text-xs sm:shadow-sm sm:hover:bg-accent"
									aria-label={t("Complete {{task}}", { task: entry.label })}
									onClick={() => {
										if (entry.assignedToOther) {
											setConfirmEntry(entry);
											setConfirmOpen(true);
										} else {
											handleComplete(entry.id);
										}
									}}
								>
									<span className="flex h-9 w-9 items-center justify-center rounded-lg border border-input bg-background shadow-sm transition-colors group-hover:bg-accent sm:contents">
										<CheckIcon className="h-4 w-4" />
									</span>
									<span className="hidden sm:inline">{t("Complete")}</span>
								</Button>
							) : null}
						</div>
					</li>
				);
			})}
		</ul>
	);
	const groups = [
		{ key: "mine", label: mineLabel ?? t("Yours") },
		{ key: "open", label: t("Open") },
		{ key: "others", label: t("Everyone else's") },
	];

	const renderHeading = (label: string, count: number) => (
		<>
			{label}
			<span className="ml-2 font-normal tabular-nums text-muted-foreground">{count}</span>
		</>
	);

	return (
		<div className="space-y-6">
			{entries.length === 0 ? (
				<p className="text-sm text-muted-foreground">{t("No tasks to do right now.")}</p>
			) : (
				groups.map((group) => {
					const groupEntries = entries.filter((entry) => entry.group === group.key);
					if (groupEntries.length === 0) return null;
					return collapseOthers && group.key === "others" && groupEntries.length > 5 ? (
						<details key={group.key} className="space-y-2">
							<summary className="cursor-pointer font-semibold">
								{renderHeading(group.label, groupEntries.length)}
							</summary>
							{renderEntries(groupEntries)}
						</details>
					) : (
						<section key={group.key} className="space-y-2">
							<h3 className="font-semibold">{renderHeading(group.label, groupEntries.length)}</h3>
							{renderEntries(groupEntries)}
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
		</div>
	);
};

const ProgressDots = ({ progress, target }: { progress: number; target: number }) => {
	const { t } = useTranslation();
	const label = t("{{progress}} of {{target}} done", { progress, target });
	if (target > MAX_PROGRESS_DOTS) {
		return (
			<span className="tabular-nums" aria-label={label} role="img">
				{progress}/{target}
			</span>
		);
	}
	return (
		<span className="inline-flex items-center gap-0.5" aria-label={label} role="img">
			{Array.from({ length: target }, (_, index) => index).map((index) => (
				<span
					key={index}
					className={cn(
						"h-2 w-2 rounded-full",
						index < progress ? "bg-foreground/75" : "border border-muted-foreground",
					)}
				/>
			))}
		</span>
	);
};
