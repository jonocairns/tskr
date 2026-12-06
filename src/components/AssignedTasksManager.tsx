"use client";

import { CheckIcon, Loader2Icon, PencilIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import {
	ProgressDots,
	raisedCardClassName,
	type TaskFact,
	TaskFacts,
	TaskIconTile,
	TaskPoints,
	tappableCardClassName,
} from "@/components/TaskCardParts";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/Select";
import { useToast } from "@/hooks/useToast";
import {
	CADENCE_NONE_VALUE,
	CADENCE_OPTIONS,
	DEFAULT_CADENCE_INTERVAL_MINUTES,
	DEFAULT_CADENCE_TARGET,
	formatCadenceInterval,
	formatCadenceOption,
	formatCadenceTargetLabel,
} from "@/lib/assignedTasksCadence";
import { useTranslation } from "@/lib/i18nClient";
import type { PresetIconKey } from "@/lib/presetIcons";
import { trpc } from "@/lib/trpc/react";
import { cn } from "@/lib/utils";

const UNASSIGNED_VALUE = "unassigned";
const OPEN_GROUP = "__open__";

type AssignedTaskRow = {
	id: string;
	presetId: string;
	presetLabel: string;
	iconKey: PresetIconKey | null;
	points: number;
	assigneeId: string | null;
	assigneeName: string | null;
	assigneeEmail: string | null;
	cadenceTarget: number;
	cadenceIntervalMinutes: number;
	isRecurring: boolean;
	assignedAt: string;
	progress: { completed: number; target: number; isRecurring: boolean };
	cycleState: "open" | "done" | "awaitingApproval";
};

type Draft = Pick<AssignedTaskRow, "assigneeId" | "isRecurring" | "cadenceIntervalMinutes" | "cadenceTarget">;

type EditingState = { id: string; baseline: Draft; draft: Draft; confirmingDiscard: boolean };

const pickDraft = (task: AssignedTaskRow) => ({
	assigneeId: task.assigneeId,
	isRecurring: task.isRecurring,
	cadenceIntervalMinutes: task.cadenceIntervalMinutes,
	cadenceTarget: task.cadenceTarget,
});

const isScheduleChanged = (draft: Draft, saved: Draft) =>
	draft.isRecurring !== saved.isRecurring ||
	(draft.isRecurring &&
		(draft.cadenceIntervalMinutes !== saved.cadenceIntervalMinutes || draft.cadenceTarget !== saved.cadenceTarget));

const isDraftChanged = (draft: Draft, saved: Draft) =>
	draft.assigneeId !== saved.assigneeId || isScheduleChanged(draft, saved);

const focusCard = (taskId: string) =>
	document.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`)?.focus({ preventScroll: true });

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Props = {
	householdId: string;
	currentUserId: string;
	initialTasks: AssignedTaskRow[];
	members: Array<{ id: string; name: string | null; email: string | null }>;
	highlightTaskId?: string | null;
	revealRequest?: { id: string; count: number } | null;
};

export const AssignedTasksManager = ({
	householdId,
	currentUserId,
	initialTasks,
	members,
	highlightTaskId,
	revealRequest,
}: Props) => {
	const router = useRouter();
	const { toast } = useToast();
	const { t } = useTranslation();
	const [tasks, setTasks] = useState(initialTasks);
	// The sheet edits one task at a time; its draft lives here, so server refreshes never reset it. The baseline is
	// the task as the sheet opened, so a refresh that changes the task doesn't make an untouched draft look edited.
	// The discard prompt belongs to the open sheet, so closing the sheet always closes it too.
	const [editing, setEditing] = useState<EditingState | null>(null);
	// Where focus goes once the sheet closes: the edited card (which may have moved group), a neighbour after a
	// removal, or the heading when nothing is left.
	const focusAfterCloseRef = useRef<string | null>(null);
	const headingRef = useRef<HTMLDivElement>(null);
	const sheetRef = useRef<HTMLDivElement>(null);
	// Where focus goes back to in the sheet when "Keep editing" closes the discard prompt.
	const sheetFocusRef = useRef<HTMLElement | null>(null);
	// A saved card flashes like a newly added one, since saving can move it to another group.
	const [savedFlashId, setSavedFlashId] = useState<string | null>(null);

	useEffect(() => {
		setTasks(initialTasks);
	}, [initialTasks]);

	useEffect(() => {
		if (!savedFlashId) {
			return;
		}
		const timeout = setTimeout(() => setSavedFlashId(null), 3000);
		return () => clearTimeout(timeout);
	}, [savedFlashId]);

	const memberLabel = (member: { name: string | null; email: string | null }) =>
		member.name ?? member.email ?? t("Unknown");

	// Yours, then Open, then everyone else by name. Only assignees with tasks get a group.
	const groups = useMemo(() => {
		const sorted = [...tasks].sort((a, b) => new Date(b.assignedAt).getTime() - new Date(a.assignedAt).getTime());
		const byKey = new Map<string, { key: string; label: string; tasks: AssignedTaskRow[] }>();
		for (const task of sorted) {
			const key = task.assigneeId ?? OPEN_GROUP;
			const label =
				key === OPEN_GROUP
					? t("Open")
					: key === currentUserId
						? t("Yours")
						: (task.assigneeName ?? task.assigneeEmail ?? t("Unknown"));
			const group = byKey.get(key) ?? { key, label, tasks: [] };
			group.tasks.push(task);
			byKey.set(key, group);
		}
		const rank = (key: string) => (key === currentUserId ? 0 : key === OPEN_GROUP ? 1 : 2);
		return [...byKey.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label));
	}, [currentUserId, t, tasks]);
	const orderedTasks = groups.flatMap((group) => group.tasks);

	// "View" from the add form scrolls to the card and focuses it. The request waits for the card if the
	// refreshed list hasn't arrived yet.
	const [pendingRevealId, setPendingRevealId] = useState<string | null>(null);
	useEffect(() => {
		if (revealRequest) {
			setPendingRevealId(revealRequest.id);
		}
	}, [revealRequest]);
	useEffect(() => {
		if (!pendingRevealId || !tasks.some((task) => task.id === pendingRevealId)) {
			return;
		}
		requestAnimationFrame(() => {
			const card = document.querySelector<HTMLElement>(`[data-task-id="${pendingRevealId}"]`);
			card?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
			card?.focus({ preventScroll: true });
			setPendingRevealId(null);
		});
	}, [pendingRevealId, tasks]);

	const editingTask = editing ? tasks.find((task) => task.id === editing.id) : undefined;
	const draft = editing?.draft;
	const isDirty = Boolean(editing && editingTask && isDraftChanged(editing.draft, editing.baseline));

	const closeEditor = () => setEditing(null);
	const setConfirmingDiscard = (confirmingDiscard: boolean) =>
		setEditing((current) => current && { ...current, confirmingDiscard });

	const updateMutation = trpc.assignedTasks.update.useMutation({
		onSuccess: (result, variables) => {
			const member = members.find((item) => item.id === result.assignedTask.assignedToId);
			setTasks((previous) =>
				previous.map((task) =>
					task.id === variables.id
						? {
								...task,
								assigneeId: result.assignedTask.assignedToId,
								assigneeName: member?.name ?? null,
								assigneeEmail: member?.email ?? null,
								cadenceTarget: result.assignedTask.cadenceTarget,
								cadenceIntervalMinutes: result.assignedTask.cadenceIntervalMinutes,
								isRecurring: result.assignedTask.isRecurring,
							}
						: task,
				),
			);
			const label = tasks.find((task) => task.id === variables.id)?.presetLabel ?? t("Task");
			toast({ title: t("{{task}} saved.", { task: label }) });
			setSavedFlashId(variables.id);
			// Only the sheet that was saved closes; another task's draft is left alone.
			setEditing((current) => (current?.id === variables.id ? null : current));
			router.refresh();
		},
		onError: (error) => {
			toast({
				title: t("Unable to update task"),
				description: error.message ?? t("Please try again."),
				variant: "destructive",
			});
		},
	});

	const deleteMutation = trpc.assignedTasks.delete.useMutation({
		onMutate: async (variables) => {
			const removedTask = tasks.find((task) => task.id === variables.id);
			setTasks((previous) => previous.filter((task) => task.id !== variables.id));
			return { removedTask };
		},
		onError: (error, _variables, context) => {
			// Put back only the removed task, so edits saved or refreshed in the meantime are kept.
			const removedTask = context?.removedTask;
			if (removedTask) {
				setTasks((previous) =>
					previous.some((task) => task.id === removedTask.id) ? previous : [...previous, removedTask],
				);
			}
			toast({
				title: t("Unable to remove task"),
				description: error.message ?? t("Please try again."),
				variant: "destructive",
			});
		},
		onSuccess: () => {
			toast({ title: t("Task removed") });
			router.refresh();
		},
	});

	const isSaving = updateMutation.isPending;

	const openEditor = (task: AssignedTaskRow) => {
		focusAfterCloseRef.current = task.id;
		const baseline = pickDraft(task);
		setEditing({ id: task.id, baseline, draft: baseline, confirmingDiscard: false });
	};
	// Escape, the scrim, the close button and Cancel all come here, so an edited draft is never lost silently. The
	// sheet stays open while saving, so the save's result always lands on the sheet that made it.
	const requestClose = () => {
		if (isSaving) {
			return;
		}
		if (isDirty) {
			sheetFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
			setConfirmingDiscard(true);
		} else {
			closeEditor();
		}
	};
	const updateDraft = (updates: Partial<Draft>) =>
		setEditing((current) => current && { ...current, draft: { ...current.draft, ...updates } });

	// Runs once dialogs settle. With the sheet still open ("Keep editing"), focus goes back to where it was in the
	// sheet; otherwise to the edited card (which may have moved group), a neighbour after a removal, or the heading.
	const restoreFocus = () =>
		requestAnimationFrame(() => {
			const sheet = sheetRef.current;
			if (sheet) {
				const previous = sheetFocusRef.current;
				(previous && sheet.contains(previous) ? previous : sheet).focus();
				return;
			}
			const target = focusAfterCloseRef.current;
			if (target && document.querySelector(`[data-task-id="${target}"]`)) {
				focusCard(target);
			} else {
				headingRef.current?.focus();
			}
		});

	const handleSave = () => {
		if (!editing || !draft) {
			return;
		}
		updateMutation.mutate({
			householdId,
			id: editing.id,
			cadenceTarget: draft.isRecurring ? Math.max(1, Math.floor(draft.cadenceTarget || 1)) : DEFAULT_CADENCE_TARGET,
			cadenceIntervalMinutes: draft.isRecurring
				? Math.max(1, draft.cadenceIntervalMinutes || 1)
				: DEFAULT_CADENCE_INTERVAL_MINUTES,
			isRecurring: draft.isRecurring,
			assigneeId: draft.assigneeId,
		});
	};

	const handleRemove = () => {
		if (!editing) {
			return;
		}
		// The card is about to go, so focus moves to its neighbour, or the heading when it was the last.
		const index = orderedTasks.findIndex((task) => task.id === editing.id);
		const neighbour = orderedTasks[index + 1] ?? orderedTasks[index - 1];
		focusAfterCloseRef.current = neighbour?.id ?? null;
		deleteMutation.mutate({ householdId, id: editing.id });
		closeEditor();
	};

	const getCardFacts = (task: AssignedTaskRow) => {
		const facts: TaskFact[] = [];
		if (task.cycleState === "awaitingApproval") {
			facts.push({
				key: "awaiting",
				content: t("Awaiting approval"),
				className: "whitespace-nowrap font-medium text-foreground/80",
			});
		}
		const target = Math.max(task.cadenceTarget, 1);
		facts.push({
			key: "cadence",
			content: (
				<>
					{task.isRecurring ? formatCadenceInterval(task.cadenceIntervalMinutes, t) : t("One-off")}
					{target > 1 ? <ProgressDots progress={Math.min(task.progress.completed, target)} target={target} /> : null}
				</>
			),
			className: "gap-1.5 whitespace-nowrap",
		});
		if (task.cycleState === "done") {
			facts.push({
				key: "done",
				content: (
					<>
						<CheckIcon className="h-3 w-3" aria-hidden="true" />
						{task.isRecurring ? t("Done this cycle") : t("Done")}
					</>
				),
				className: "gap-1 whitespace-nowrap text-emerald-700 dark:text-emerald-400",
			});
		}
		return facts;
	};

	// Progress reflects the saved schedule, so an unsaved schedule change would contradict it.
	const formatProgress = (task: AssignedTaskRow, current: Draft, baseline: Draft) =>
		isScheduleChanged(current, baseline)
			? t("Save to update progress")
			: task.progress.isRecurring
				? t("{{completed}}/{{target}} this cycle", {
						completed: task.progress.completed,
						target: task.progress.target,
					})
				: t("{{completed}}/{{target}} completed", {
						completed: task.progress.completed,
						target: task.progress.target,
					});

	const highlighted = (taskId: string) => taskId === highlightTaskId || taskId === savedFlashId;

	return (
		<Card>
			<CardHeader>
				<div className="flex items-baseline gap-2">
					<CardTitle ref={headingRef} tabIndex={-1} className="text-xl focus:outline-none">
						{t("All tasks")}
					</CardTitle>
					{tasks.length > 0 ? <span className="text-sm tabular-nums text-muted-foreground">{tasks.length}</span> : null}
				</div>
				<CardDescription>{t("Tap a task to change who does it and how often.")}</CardDescription>
			</CardHeader>
			<CardContent>
				{tasks.length === 0 ? (
					<p className="text-sm text-muted-foreground">{t("No tasks yet.")}</p>
				) : (
					<div className="space-y-6">
						{groups.map((group) => {
							const headingId = `manage-group-${group.key}`;
							return (
								<section key={group.key} aria-labelledby={headingId} className="space-y-2">
									<h3 id={headingId} className="font-semibold wrap-anywhere">
										{group.label}
										<span className="ml-2 font-normal tabular-nums text-muted-foreground">{group.tasks.length}</span>
									</h3>
									<ul className="space-y-2">
										{group.tasks.map((task) => {
											const factsId = `manage-facts-${task.id}`;
											const pointsId = `manage-points-${task.id}`;
											return (
												<li key={task.id}>
													{/* aria-label replaces the card's text, so its facts and points describe it. */}
													<button
														type="button"
														data-task-id={task.id}
														aria-label={t("Edit {{task}}", { task: task.presetLabel })}
														aria-describedby={`${factsId} ${pointsId}`}
														onClick={() => openEditor(task)}
														className={cn(
															raisedCardClassName,
															tappableCardClassName,
															"min-h-14",
															highlighted(task.id) &&
																"animate-row-highlight motion-reduce:animate-none motion-reduce:bg-emerald-500/10 motion-reduce:shadow-[inset_3px_0_0_oklch(69.6%_0.17_162.48)]",
														)}
													>
														<TaskIconTile iconKey={task.iconKey} />
														<span className="block min-w-0 flex-1">
															<span className="block font-semibold wrap-anywhere">{task.presetLabel}</span>
															<TaskFacts id={factsId} facts={getCardFacts(task)} />
														</span>
														<TaskPoints points={task.points} id={pointsId} />
														<span
															aria-hidden="true"
															className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-input bg-background text-muted-foreground transition-colors group-hover:border-primary group-hover:text-foreground"
														>
															<PencilIcon className="h-4 w-4" />
														</span>
													</button>
												</li>
											);
										})}
									</ul>
								</section>
							);
						})}
					</div>
				)}
			</CardContent>
			<Dialog
				open={editing !== null}
				onOpenChange={(open) => {
					if (!open) {
						requestClose();
					}
				}}
			>
				{editing && draft ? (
					<DialogContent
						closeLabel={t("Close")}
						ref={sheetRef}
						onCloseAutoFocus={(event) => {
							event.preventDefault();
							restoreFocus();
						}}
					>
						{editingTask ? (
							<>
								<div className="flex items-center gap-3 pr-10">
									<TaskIconTile iconKey={editingTask.iconKey} />
									<div className="min-w-0 flex-1">
										<DialogTitle>{editingTask.presetLabel}</DialogTitle>
										<DialogDescription className="text-xs">
											{formatProgress(editingTask, draft, editing.baseline)}
										</DialogDescription>
									</div>
									<TaskPoints points={editingTask.points} />
								</div>
								<div className="grid gap-2">
									<Label htmlFor="edit-assignee">{t("Assignee")}</Label>
									<Select
										value={draft.assigneeId ?? UNASSIGNED_VALUE}
										onValueChange={(value) => {
											// Radix's hidden native select can report "" while items mount; ignore it.
											if (!value) {
												return;
											}
											updateDraft({ assigneeId: value === UNASSIGNED_VALUE ? null : value });
										}}
										disabled={isSaving}
									>
										<SelectTrigger id="edit-assignee" className="h-11 sm:h-9">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value={UNASSIGNED_VALUE}>{t("Open")}</SelectItem>
											{members.map((member) => (
												<SelectItem key={member.id} value={member.id}>
													{memberLabel(member)}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
								<div className={cn("grid gap-3", draft.isRecurring && "grid-cols-[minmax(0,1fr)_8rem]")}>
									<div className="grid content-start gap-2">
										<Label htmlFor="edit-repeats">{t("Repeats")}</Label>
										<Select
											value={draft.isRecurring ? String(draft.cadenceIntervalMinutes) : CADENCE_NONE_VALUE}
											onValueChange={(value) => {
												if (!value) {
													return;
												}
												// Switching to one-off keeps the schedule in the draft, so switching back restores it.
												updateDraft(
													value === CADENCE_NONE_VALUE
														? { isRecurring: false }
														: { isRecurring: true, cadenceIntervalMinutes: Number.parseInt(value, 10) },
												);
											}}
											disabled={isSaving}
										>
											<SelectTrigger id="edit-repeats" className="h-11 sm:h-9">
												<SelectValue placeholder={t("Select repeat interval")} />
											</SelectTrigger>
											<SelectContent>
												{CADENCE_OPTIONS.map((option) => (
													<SelectItem key={option.value} value={option.value}>
														{formatCadenceOption(option.value, t)}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									</div>
									{draft.isRecurring ? (
										<div className="grid content-start gap-2">
											<Label htmlFor="edit-target" className="whitespace-nowrap">
												{formatCadenceTargetLabel(draft.cadenceIntervalMinutes, t)}
											</Label>
											<Input
												id="edit-target"
												type="number"
												inputMode="numeric"
												min={1}
												className="h-11 sm:h-9"
												value={draft.cadenceTarget || ""}
												onChange={(event) =>
													// Empty while retyping; clamped on blur and save.
													updateDraft({ cadenceTarget: Number.parseInt(event.target.value, 10) || 0 })
												}
												onBlur={() => updateDraft({ cadenceTarget: Math.max(1, draft.cadenceTarget || 1) })}
												disabled={isSaving}
											/>
										</div>
									) : null}
								</div>
								<div className="flex items-center gap-2 pt-1">
									<AlertDialog>
										<AlertDialogTrigger asChild>
											<Button
												type="button"
												variant="ghost"
												disabled={isSaving}
												className="-ml-2 h-11 px-3 text-destructive sm:h-9 hover:bg-destructive/10 hover:text-destructive dark:text-red-400"
											>
												<Trash2Icon aria-hidden="true" />
												{t("Remove")}
											</Button>
										</AlertDialogTrigger>
										<AlertDialogContent>
											<AlertDialogHeader>
												<AlertDialogTitle>{t("Remove task?")}</AlertDialogTitle>
												<AlertDialogDescription>
													{t("This removes the task from the list. Its completions stay in Done.")}
												</AlertDialogDescription>
											</AlertDialogHeader>
											<AlertDialogFooter>
												<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
												<AlertDialogAction
													type="button"
													onClick={handleRemove}
													className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
												>
													{t("Remove")}
												</AlertDialogAction>
											</AlertDialogFooter>
										</AlertDialogContent>
									</AlertDialog>
									<span className="flex-1" />
									<Button
										type="button"
										variant="outline"
										className="h-11 sm:h-9"
										onClick={requestClose}
										disabled={isSaving}
									>
										{t("Cancel")}
									</Button>
									<Button
										type="button"
										className="h-11 min-w-20 sm:h-9"
										disabled={!isDirty || isSaving}
										onClick={handleSave}
									>
										{isSaving ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
										{t("Save")}
									</Button>
								</div>
							</>
						) : (
							<>
								<DialogTitle>{t("Task removed")}</DialogTitle>
								<DialogDescription>{t("This task is no longer on the list.")}</DialogDescription>
							</>
						)}
					</DialogContent>
				) : null}
			</Dialog>
			<AlertDialog open={editing?.confirmingDiscard ?? false} onOpenChange={setConfirmingDiscard}>
				<AlertDialogContent
					onCloseAutoFocus={(event) => {
						// The prompt has no trigger, so focus is placed by hand: back into the sheet, or after the sheet.
						event.preventDefault();
						restoreFocus();
					}}
				>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Discard changes?")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("Your changes to {{task}} haven't been saved.", { task: editingTask?.presetLabel ?? t("Task") })}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("Keep editing")}</AlertDialogCancel>
						<AlertDialogAction type="button" onClick={closeEditor}>
							{t("Discard")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
};
