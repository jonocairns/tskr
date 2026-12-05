"use client";

import { CheckIcon, ClockIcon } from "lucide-react";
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
import { ToastAction } from "@/components/ui/Toast";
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
	// One clock read per render: the "Due" text and its amber must agree even across midnight.
	const now = new Date();

	const utils = trpc.useUtils();

	const revertMutation = trpc.logs.updateStatus.useMutation({
		onSuccess: () => {
			toast({ title: t("Entry reverted"), description: t("The points from this entry were removed.") });
			utils.logs.invalidate();
			router.refresh();
		},
		onError: (error) => {
			toast({
				title: t("Unable to undo"),
				description: error.message ?? t("Try again shortly."),
				variant: "destructive",
			});
			router.refresh();
		},
	});

	const completeMutation = trpc.assignedTasks.complete.useMutation({
		onSuccess: (result) => {
			const isPendingApproval = result.entry.status === "PENDING";
			// A whole card completes on one tap, so the toast offers Undo like Quick log. Send one revert per toast.
			let undoRequested = false;
			toast({
				title: isPendingApproval ? t("Submitted for approval") : t("Task completed"),
				description: isPendingApproval
					? t("Completion logged and waiting on approval.")
					: t("Completion logged and points added."),
				variant: isPendingApproval ? "warning" : "success",
				duration: 8000,
				action: (
					<ToastAction
						altText={t("Undo from History")}
						onClick={() => {
							if (undoRequested) return;
							undoRequested = true;
							revertMutation.mutate({ id: result.entry.id, action: "revert" });
						}}
					>
						{t("Undo")}
					</ToastAction>
				),
			});
			utils.logs.invalidate();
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

	const getFacts = (entry: AssignedTaskEntry, now: Date) => {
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
			// Judge days with the same clock and zone as the text, so the colour never disagrees with the word.
			// Days left counts today; amber once it is the due day, or once keeping up needs more than one a day.
			const daysLeft =
				getTimeZoneDayNumber(new Date(entry.dueOn), householdTimeZone) -
				getTimeZoneDayNumber(now, householdTimeZone) +
				1;
			const isPressing = daysLeft <= 1 || target - entry.progress > daysLeft;
			facts.push({
				key: "due",
				content: t("Due {{when}}", { when: formatWhen(entry.dueOn, now) }),
				className: cn("whitespace-nowrap", isPressing && "font-medium text-amber-700 dark:text-amber-400"),
			});
		} else if (entry.nextResetAt) {
			facts.push({ key: "reset", content: t("Resets {{when}}", { when: formatWhen(entry.nextResetAt, now) }) });
		}
		return facts;
	};

	const handleTap = (entry: AssignedTaskEntry) => {
		if (entry.assignedToOther) {
			setConfirmEntry(entry);
			setConfirmOpen(true);
		} else {
			handleComplete(entry.id);
		}
	};

	// Spans only: the available card is a button, which allows phrasing content alone.
	const renderContent = (entry: AssignedTaskEntry, factsId: string, pointsId: string) => (
		<>
			<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
				<PresetIconGlyph iconKey={entry.iconKey} className="h-5 w-5 text-foreground" />
			</span>
			<span className="block min-w-0 flex-1">
				<span
					className={cn(
						"block break-words font-semibold",
						entry.state === "awaitingApproval" && "text-muted-foreground",
					)}
				>
					{entry.label}
				</span>
				{/* Each fact carries a leading separator; the negative margin clips the one that starts a line. */}
				<span className="mt-0.5 block overflow-hidden text-xs font-normal text-muted-foreground">
					<span id={factsId} className="-ml-3 flex flex-wrap items-center gap-y-0.5">
						{getFacts(entry, now).map((fact) => (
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
					</span>
				</span>
			</span>
			<span className="shrink-0 text-sm font-semibold tabular-nums">
				<span aria-hidden="true">{t("+{{points}}", { points: entry.points })}</span>
				<span id={pointsId} className="sr-only">
					{t("{{count}} points", { count: entry.points })}
				</span>
			</span>
		</>
	);

	const cardClassName =
		"flex w-full items-center gap-3 rounded-xl border border-raised-border bg-raised px-3 py-2.5 text-left shadow-sm";

	const renderEntries = (groupEntries: AssignedTaskEntry[]) => (
		<ul className="space-y-2">
			{groupEntries.map((entry) => {
				const factsId = `todo-facts-${entry.id}`;
				// aria-label replaces the card's text, so the points join the facts as its description.
				const pointsId = `todo-points-${entry.id}`;
				return (
					<li key={entry.id}>
						{entry.state === "available" ? (
							// The whole card completes the task, like a Quick log tile; the round tick says so.
							<button
								type="button"
								disabled={isPending}
								aria-label={t("Complete {{task}}", { task: entry.label })}
								aria-describedby={`${factsId} ${pointsId}`}
								onClick={() => handleTap(entry)}
								className={cn(
									cardClassName,
									"group cursor-pointer transition hover:-translate-y-0.5 hover:border-primary/60 hover:bg-accent/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0",
								)}
							>
								{renderContent(entry, factsId, pointsId)}
								<span
									aria-hidden="true"
									className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-input bg-background text-muted-foreground transition-colors group-hover:border-primary group-hover:text-foreground"
								>
									<CheckIcon className="h-4 w-4" />
								</span>
							</button>
						) : (
							<div className={cardClassName}>
								{renderContent(entry, factsId, pointsId)}
								<span
									aria-hidden="true"
									className="flex h-9 w-9 shrink-0 items-center justify-center text-muted-foreground"
								>
									<ClockIcon className="h-4 w-4" />
								</span>
							</div>
						)}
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
