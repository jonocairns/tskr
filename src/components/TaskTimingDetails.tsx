"use client";

import type { inferRouterOutputs } from "@trpc/server";
import { CalendarClockIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { OccurrenceAssigneeField, SeriesAssigneeField } from "@/components/TaskAssigneeFields";
import { TaskReminderFields } from "@/components/TaskReminderFields";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";
import { useRelativeWhen } from "@/hooks/useRelativeWhen";
import { isTaskTimingErrorCode } from "@/lib/appErrorCodes";
import { getAppErrorCode, getErrorMessage } from "@/lib/appErrors";
import { formatCadenceInterval } from "@/lib/assignedTasksCadence";
import type { DateFormat, TimeFormat } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import { reminderInputSchema } from "@/lib/taskReminders";
import {
	TASK_SCHEDULE_INTERVALS,
	type TaskScheduleInterval,
	type TaskTimingInput,
	taskTimingSchema,
} from "@/lib/taskTiming";
import { createLatestRunner, foldDefaultOpening, hasMoreTiming, withDefaultOpening } from "@/lib/taskTimingForm";
import { trpc } from "@/lib/trpc/react";
import type { AppRouter } from "@/server/routers/_app";

type RouterOutputs = inferRouterOutputs<AppRouter>;

type Details = RouterOutputs["assignedTasks"]["timingDetails"];
type Preview = RouterOutputs["assignedTasks"]["previewTiming"];
type Timing = NonNullable<Details["occurrence"]>["timing"];
type Scope = "occurrence" | "series" | "flexible";
type Formats = { dateFormat: DateFormat; timeFormat: TimeFormat };
type Props = Formats & { householdId: string; id: string; label: string };
// An undefined preview shows the saved timing; null hides the summary while the draft cannot be resolved.
type Summary = { preview: Preview | null | undefined; error: string | null };

const emptyTiming = { show: null, at: null, by: null, expires: null } satisfies TaskTimingInput;
const PREVIEW_DELAY_MS = 400;

const TimingField = ({
	id,
	name,
	label,
	defaultValue,
	hint,
	noteId,
}: {
	id: string;
	name: keyof TaskTimingInput;
	label: string;
	defaultValue: string | null;
	hint?: string | null;
	noteId?: string | null;
}) => (
	<div className="grid gap-1 text-sm">
		<label htmlFor={id}>{label}</label>
		<Input
			id={id}
			name={name}
			type="datetime-local"
			defaultValue={defaultValue ?? ""}
			aria-describedby={[noteId, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined}
		/>
		{hint ? (
			<p id={`${id}-hint`} className="text-xs text-muted-foreground">
				{hint}
			</p>
		) : null}
	</div>
);

const CompletionRepeatForm = ({
	householdId,
	id,
	settings,
	onSaved,
}: Pick<Props, "householdId" | "id"> & { settings: Details["completionRepeat"]; onSaved: () => void }) => {
	const { t } = useTranslation();
	const [repeat, setRepeat] = useState(settings.interval !== null);
	const [interval, setInterval] = useState<TaskScheduleInterval>(
		TASK_SCHEDULE_INTERVALS.find((value) => value === settings.interval) ?? 10080,
	);
	const nextInterval = repeat ? interval : null;
	const save = trpc.assignedTasks.saveCompletionRepeat.useMutation({ onSuccess: onSaved });
	if (!settings.canConfigure) {
		return settings.interval !== null ? (
			<p className="text-sm">
				{t("After completion · {{interval}}", { interval: formatCadenceInterval(settings.interval, t) })}
			</p>
		) : null;
	}
	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (!save.isPending && nextInterval !== settings.interval)
					save.mutate({ householdId, id, interval: nextInterval });
			}}
		>
			<fieldset className="grid gap-2" disabled={save.isPending}>
				<label className="grid gap-1 text-sm">
					{t("Repeat")}
					<select
						className="h-9 rounded-md border border-input bg-background px-2"
						value={repeat ? "after" : "none"}
						onChange={(event) => setRepeat(event.target.value === "after")}
					>
						<option value="none">{t("Does not repeat")}</option>
						<option value="after">{t("After completion")}</option>
					</select>
				</label>
				{repeat ? (
					<label className="grid gap-1 text-sm">
						{t("Repeat interval")}
						<select
							className="h-9 rounded-md border border-input bg-background px-2"
							value={interval}
							onChange={(event) => {
								const selected = TASK_SCHEDULE_INTERVALS.find((value) => value === Number(event.target.value));
								if (selected) setInterval(selected);
							}}
						>
							{TASK_SCHEDULE_INTERVALS.map((value) => (
								<option key={value} value={value}>
									{formatCadenceInterval(value, t)}
								</option>
							))}
						</select>
					</label>
				) : null}
			</fieldset>
			{nextInterval !== settings.interval ? (
				<Button type="submit" size="sm" disabled={save.isPending}>
					{t("Save repeat")}
				</Button>
			) : null}
			{save.error ? (
				<p className="text-sm text-destructive" role="alert">
					{getErrorMessage(save.error, t)}
				</p>
			) : null}
		</form>
	);
};

const TimingPreview = ({
	timing,
	label,
	timeZone,
	dateFormat,
	timeFormat,
}: Formats & { timing: Timing; label: string; timeZone: string }) => {
	const { t } = useTranslation();
	const when = useRelativeWhen({ timeZone, dateFormat, timeFormat });
	return (
		<div className="space-y-0.5 rounded-md bg-muted p-2 text-sm">
			<p className="font-medium">{label}</p>
			<p>{timing.availableAt ? t("Shows {{when}}", { when: when(timing.availableAt) }) : t("Shows immediately")}</p>
			{timing.intendedAt ? <p>{t("Planned {{when}}", { when: when(timing.intendedAt) })}</p> : null}
			{timing.dueAt ? <p>{t("Due {{when}}", { when: when(timing.dueAt) })}</p> : null}
			{timing.expiresAt ? <p>{t("Closes {{when}}", { when: when(timing.expiresAt) })}</p> : null}
			{timing.reminder?.at && timing.reminder.recipient ? (
				<p>
					{t("Reminds {{name}} {{when}}", {
						name: timing.reminder.recipient.name ?? timing.reminder.recipient.email ?? t("Unknown"),
						when: when(timing.reminder.at),
					})}
				</p>
			) : null}
			{timing.reminder && (!timing.reminder.inWindow || !timing.reminder.recipient) ? (
				<p className="text-muted-foreground">
					{timing.reminder.recipient
						? t("This reminder falls outside the task's available time.")
						: t("Choose a current member to receive this reminder.")}
				</p>
			) : null}
		</div>
	);
};

const TimingForm = ({
	details,
	scope,
	onSaved,
	householdId,
	id,
	dateFormat,
	timeFormat,
}: Props & { details: Details; scope: Scope; onSaved: () => void }) => {
	const { t } = useTranslation();
	const fieldId = useId();
	const formRef = useRef<HTMLFormElement>(null);
	const [{ preview, error: previewError }, setSummary] = useState<Summary>({ preview: undefined, error: null });
	const [previewStale, setPreviewStale] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [confirmSkip, setConfirmSkip] = useState(false);
	const [reminderChanged, setReminderChanged] = useState(false);
	const initialRotation = details.series?.rotationMemberIds ?? null;
	const [rotation, setRotation] = useState(initialRotation);
	const initialOverride = details.occurrence?.assignment?.override ?? null;
	const [override, setOverride] = useState(initialOverride);
	const utils = trpc.useUtils();
	const series = scope === "series";
	const flexible = scope === "flexible";
	const occurrence = details.occurrence;
	const initial = series ? (details.series ?? occurrence) : occurrence;
	const zone = initial?.timeZone ?? details.timeZone;
	const when = useRelativeWhen({ timeZone: zone, dateFormat, timeFormat });
	const taskId = !series && occurrence ? occurrence.id : id;
	const local = initial?.local ?? emptyTiming;
	// A calendar repeat and its occurrences always open at a set time; a one-off can stay open-ended.
	const scheduled = series || details.isScheduled;
	const shown = foldDefaultOpening(local, scheduled);
	const [values, setValues] = useState(shown);
	const [moreOpen, setMoreOpen] = useState(hasMoreTiming(shown));
	// One occurrence keeps its stored opening while the field stays empty; a series follows its At or By date.
	const keptOpening =
		scope === "occurrence" && shown.show === null && local.show
			? {
					local: local.show,
					timeZone: zone,
					cutoff: local.expires === null ? (occurrence?.timing.expiresAt ?? null) : null,
				}
			: null;
	const canEditTiming = series || occurrence?.canEdit;
	const canReassign = scope === "occurrence" && occurrence?.assignment?.canReassign;
	const canEditReminder = series || flexible || occurrence?.canSetReminder;
	const validRotation = !series || !rotation || rotation.length >= 2;
	const rotationChanged = series && JSON.stringify(rotation) !== JSON.stringify(initialRotation);
	const reassigned = scope === "occurrence" && override?.memberId !== initialOverride?.memberId;
	const canChange = canEditTiming || (canReassign && reassigned) || (canEditReminder && reminderChanged);
	const hasEdit = validRotation && canChange;
	const previewTiming = preview === undefined ? initial?.timing : preview?.timing;
	const previewZone =
		previewTiming && "timeZone" in previewTiming && typeof previewTiming.timeZone === "string"
			? previewTiming.timeZone
			: (preview?.timeZone ?? zone);
	const following = series
		? preview === undefined
			? details.series?.following
			: preview?.following
		: details.following;
	const emptyShow = withDefaultOpening({ ...values, show: null }, scheduled, keptOpening).show;
	const noteId =
		scheduled && canEditTiming && !values.by && !values.at && !values.show && !emptyShow ? `${fieldId}-note` : null;
	const showHint = values.show
		? null
		: !scheduled
			? t("Shows on To do straight away.")
			: keptOpening && emptyShow === keptOpening.local && occurrence?.timing.availableAt
				? t("Shows {{when}}, as it does now.", { when: when(occurrence.timing.availableAt) })
				: t("Shows from midnight on the day of its At or By time.");
	const expiresHint = values.expires
		? null
		: series
			? t("Closes when the next one opens.")
			: scheduled
				? t("Closes one repeat after it shows, normally when the next one opens.")
				: t("Stays on To do until it's done.");
	const reminder = series ? details.seriesReminder : (occurrence?.reminderInput ?? { mode: "OFF" as const });
	const hasSeriesAssignee = rotation
		? details.assignmentMembers.some((member) => rotation.includes(member.id))
		: details.members.some((member) => member.userId === details.defaultAssigneeId);
	const hasOccurrenceAssignee = reassigned && override ? override.memberId !== null : Boolean(occurrence?.assignedToId);

	const readInput = (form: HTMLFormElement) => {
		const data = new FormData(form);
		const field = (name: keyof TaskTimingInput) => String(data.get(name) ?? "") || null;
		const interval = TASK_SCHEDULE_INTERVALS.find((value) => value === Number(data.get("interval")));
		const reminderInput = reminderChanged
			? reminderInputSchema.safeParse({
					mode: data.get("reminderMode"),
					local: data.get("reminderLocal"),
					minutes: Number(data.get("reminderMinutes")),
					day: Number(data.get("reminderDay")),
					time: data.get("reminderTime"),
					openRecipientMemberId: data.get("reminderRecipient") || null,
				})
			: null;
		if (reminderInput && !reminderInput.success) return null;
		return {
			householdId,
			id: taskId,
			scope,
			timing: canEditTiming
				? withDefaultOpening(
						{ show: field("show"), at: field("at"), by: field("by"), expires: field("expires") },
						scheduled,
						keptOpening,
					)
				: local,
			interval,
			position: series ? details.series?.position : undefined,
			reminder: reminderInput?.data,
			rotationMemberIds: rotationChanged ? rotation : undefined,
			occurrenceAssignee: reassigned ? override : undefined,
		};
	};

	// The delayed request reads the form as it stands when the pause ends, not when the edit began.
	const latestSummary = useRef<() => Promise<Summary>>(async () => ({ preview: undefined, error: null }));
	useEffect(() => {
		latestSummary.current = async () => {
			const form = formRef.current;
			// With nothing to save, the saved timing is still the right summary.
			if (!form || !canChange) return { preview: undefined, error: null };
			const input = validRotation ? readInput(form) : null;
			// A year still being typed is a complete but unusable value.
			if (!input || !taskTimingSchema.safeParse(input.timing).success) return { preview: null, error: null };
			try {
				// Each pause asks once: the shared defaults would retry a rejected draft and reuse an older answer.
				const preview = await utils.assignedTasks.previewTiming.fetch(input, { retry: false, staleTime: 0 });
				return { preview, error: null };
			} catch (error) {
				const code = getAppErrorCode(error);
				// The note under By already asks for a time.
				const { show, at, by } = input.timing;
				if (code === "TASK_TIMING_NEEDS_TIME" && scheduled && !show && !at && !by) {
					return { preview: null, error: null };
				}
				// Only the timing reasons have copy that explains the draft; anything else gets a plain notice.
				return {
					preview: null,
					error: isTaskTimingErrorCode(code) ? getErrorMessage(error, t, code) : t("Couldn't update the summary."),
				};
			}
		};
	});
	const [previewRunner] = useState(() =>
		createLatestRunner<Summary>({
			delayMs: PREVIEW_DELAY_MS,
			run: () => latestSummary.current(),
			onResult: (result) => {
				setSummary(result ?? { preview: null, error: null });
				setPreviewStale(false);
			},
		}),
	);
	useEffect(() => previewRunner.cancel, [previewRunner]);
	const schedulePreview = () => {
		setPreviewStale(true);
		previewRunner.schedule();
	};
	const refreshPreview = () => {
		setError(null);
		schedulePreview();
	};
	// A save or skip disables the fields, which drops them from the form data, so wait for its outcome.
	const cancelPreview = () => {
		previewRunner.cancel();
		setPreviewStale(false);
	};
	const failed = (error: unknown) => {
		setError(getErrorMessage(error, t));
		// A rejected time can sit in a section the member has folded away.
		if (hasMoreTiming(values)) setMoreOpen(true);
		schedulePreview();
	};
	const save = trpc.assignedTasks.saveTiming.useMutation({ onSuccess: onSaved, onError: failed });
	const skip = trpc.assignedTasks.skipOccurrence.useMutation({ onSuccess: onSaved, onError: failed });
	const pending = save.isPending || skip.isPending;
	const canSubmit = !pending && hasEdit;

	const handleChange = (event: FormEvent<HTMLFormElement>) => {
		const { target } = event;
		if (target instanceof HTMLInputElement && Object.hasOwn(emptyTiming, target.name)) {
			setValues((current) => ({ ...current, [target.name]: target.value || null }));
		}
		refreshPreview();
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!canSubmit) return;
		const input = readInput(event.currentTarget);
		if (!input) {
			setError(t("Check the reminder time and recipient."));
			return;
		}
		// A year still being typed is a complete value the server would reject without a readable reason.
		if (!taskTimingSchema.safeParse(input.timing).success) {
			setError(t("Check the year in each date and time."));
			return;
		}
		cancelPreview();
		setError(null);
		save.mutate(input);
	};

	return (
		<form ref={formRef} className="space-y-3" onSubmit={handleSubmit} onChange={handleChange}>
			<p className="text-sm text-muted-foreground">{t("All times in {{zone}}", { zone })}</p>
			{series && details.isScheduled ? (
				<p className="text-sm text-muted-foreground">
					{t("Series changes start with the next occurrence. Moves and skips are kept.")}
				</p>
			) : null}
			{series && details.cadenceEndsAt ? (
				<p className="text-sm text-muted-foreground">
					{t("The current target counts until the next cycle begins {{when}}.", { when: when(details.cadenceEndsAt) })}
				</p>
			) : null}
			{series || canReassign ? (
				<fieldset disabled={pending}>
					{series ? (
						<SeriesAssigneeField
							members={details.assignmentMembers}
							defaultAssigneeId={details.defaultAssigneeId}
							rotation={rotation}
							onChange={(value) => {
								setRotation(value);
								refreshPreview();
							}}
						/>
					) : occurrence?.assignment ? (
						<OccurrenceAssigneeField
							members={details.assignmentMembers}
							assigneeId={occurrence.assignment.assigneeId}
							initialOverride={initialOverride}
							value={override}
							onChange={(value) => {
								setOverride(value);
								refreshPreview();
							}}
						/>
					) : null}
				</fieldset>
			) : null}
			<fieldset className="grid gap-2" disabled={pending || (!canEditTiming && !canEditReminder)}>
				{series ? (
					<label className="grid gap-1 text-sm">
						{t("Repeats")}
						<select
							name="interval"
							className="h-9 rounded-md border border-input bg-background px-2"
							defaultValue={details.series?.interval ?? details.cadenceIntervalMinutes}
						>
							{TASK_SCHEDULE_INTERVALS.map((interval) => (
								<option value={interval} key={interval}>
									{formatCadenceInterval(interval, t)}
								</option>
							))}
						</select>
					</label>
				) : null}
				{!flexible && (canEditTiming || canReassign) ? (
					<fieldset className="grid gap-2" disabled={!canEditTiming}>
						<TimingField
							id={`${fieldId}-by`}
							name="by"
							label={scheduled ? t("By") : t("By (optional)")}
							defaultValue={shown.by}
							noteId={noteId}
						/>
						{noteId ? (
							<p id={noteId} className="text-xs text-muted-foreground">
								{t("Add at least one of By, At or Show on To do.")}
							</p>
						) : null}
						<details open={moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open)}>
							<summary className="w-fit cursor-pointer text-sm text-muted-foreground">{t("More timing")}</summary>
							<div className="grid gap-2 pt-2">
								<TimingField
									id={`${fieldId}-at`}
									name="at"
									label={scheduled ? t("At") : t("At (optional)")}
									defaultValue={shown.at}
									noteId={noteId}
								/>
								<TimingField
									id={`${fieldId}-show`}
									name="show"
									label={scheduled ? t("Show on To do") : t("Show on To do (optional)")}
									defaultValue={shown.show}
									hint={showHint}
									noteId={noteId}
								/>
								<TimingField
									id={`${fieldId}-expires`}
									name="expires"
									label={t("Expires at (optional)")}
									defaultValue={shown.expires}
									hint={expiresHint}
								/>
							</div>
						</details>
					</fieldset>
				) : null}
				{canEditReminder ? (
					<TaskReminderFields
						initial={reminder}
						scope={scope}
						members={details.members}
						isOpenTask={!(series ? hasSeriesAssignee : hasOccurrenceAssignee)}
						requireRecipient={reminderChanged}
						canInherit={scope === "occurrence" && details.isScheduled}
						onChange={() => setReminderChanged(true)}
					/>
				) : null}
			</fieldset>
			<div aria-live="polite" className="space-y-2">
				<div aria-busy={previewStale} className={previewStale ? "space-y-2 opacity-60" : "space-y-2"}>
					{previewTiming &&
					(previewTiming.availableAt ||
						previewTiming.intendedAt ||
						previewTiming.dueAt ||
						previewTiming.expiresAt ||
						previewTiming.reminder) ? (
						<TimingPreview
							{...{ dateFormat, timeFormat }}
							timeZone={previewZone ?? zone}
							timing={previewTiming}
							label={series ? t("Next occurrence") : t("Task timing")}
						/>
					) : null}
					{following ? (
						<TimingPreview
							{...{ dateFormat, timeFormat }}
							timeZone={following.timeZone}
							timing={following}
							label={series ? t("Following occurrence") : t("Next occurrence")}
						/>
					) : null}
				</div>
				{previewError && !previewStale ? <p className="text-xs text-muted-foreground">{previewError}</p> : null}
				{error ? (
					<p className="text-sm text-destructive" role="alert">
						{error}
					</p>
				) : null}
			</div>
			{!canEditTiming && !flexible ? (
				<p className="text-sm text-muted-foreground">
					{details.completionRepeat.isGenerated
						? t("This date follows the previous completion.")
						: t("Timing is locked after a completion is recorded.")}
				</p>
			) : null}
			{canEditTiming || canReassign || canEditReminder ? (
				<div className="flex flex-wrap gap-2">
					<Button type="submit" size="sm" disabled={!canSubmit}>
						{rotationChanged || reassigned || (canReassign && !canEditTiming)
							? t("Save changes")
							: flexible || !canEditTiming
								? t("Save reminder")
								: reminderChanged
									? t("Save task details")
									: t("Save timing")}
					</Button>
					{details.isScheduled && !series && canEditTiming && !confirmSkip ? (
						<Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setConfirmSkip(true)}>
							{t("Skip occurrence")}
						</Button>
					) : null}
				</div>
			) : null}
			{confirmSkip ? (
				<div className="space-y-2 rounded-md border p-2">
					<p className="text-sm">{t("Skip this occurrence?")}</p>
					<div className="flex gap-2">
						<Button
							type="button"
							size="sm"
							variant="destructive"
							disabled={pending}
							onClick={() => {
								cancelPreview();
								skip.mutate({ householdId, id: taskId });
							}}
						>
							{t("Skip")}
						</Button>
						<Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setConfirmSkip(false)}>
							{t("Cancel")}
						</Button>
					</div>
				</div>
			) : null}
		</form>
	);
};

const TimingEditor = (props: Props & { details: Details; onSaved: () => void }) => {
	const { details } = props;
	const { t } = useTranslation();
	const canSwitch =
		Boolean(details.occurrence) && details.canManage && (details.canCreateSeries || details.isScheduled);
	const taskScope = details.isFlexible ? "flexible" : "occurrence";
	const [scope, setScope] = useState<Scope>(details.occurrence ? taskScope : "series");
	return (
		<>
			{canSwitch ? (
				<fieldset className="flex flex-wrap gap-2">
					<legend className="sr-only">{t("Timing edit scope")}</legend>
					<Button
						type="button"
						variant={scope === taskScope ? "secondary" : "ghost"}
						size="sm"
						aria-pressed={scope === taskScope}
						onClick={() => setScope(taskScope)}
					>
						{details.isScheduled ? t("This occurrence") : details.isFlexible ? t("Flexible cycle") : t("This task")}
					</Button>
					<Button
						type="button"
						variant={scope === "series" ? "secondary" : "ghost"}
						size="sm"
						aria-pressed={scope === "series"}
						onClick={() => setScope("series")}
					>
						{details.isScheduled ? t("Entire series") : t("Repeat on a calendar")}
					</Button>
				</fieldset>
			) : null}
			<TimingForm key={scope} {...props} scope={scope} />
			{scope === "occurrence" ? <CompletionRepeatForm {...props} settings={details.completionRepeat} /> : null}
		</>
	);
};

export const TaskTimingDetails = (props: Props) => {
	const { householdId, id, label } = props;
	const { t } = useTranslation();
	const router = useRouter();
	const utils = trpc.useUtils();
	const [open, setOpen] = useState(false);
	const details = trpc.assignedTasks.timingDetails.useQuery({ householdId, id }, { enabled: open });
	const handleSaved = () => {
		setOpen(false);
		void utils.assignedTasks.timingDetails.invalidate();
		router.refresh();
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					aria-label={t("Task details for {{task}}", { task: label })}
					className="w-fit text-muted-foreground"
				>
					<CalendarClockIcon aria-hidden="true" className="size-4" />
					{t("Details")}
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				aria-label={t("Task details for {{task}}", { task: label })}
				className="max-h-[var(--radix-popover-content-available-height)] w-[min(23rem,90vw)] space-y-3 overflow-y-auto"
			>
				<h3 className="font-semibold">{label}</h3>
				{details.isError ? (
					<p className="text-sm text-destructive" role="alert">
						{getErrorMessage(details.error, t)}
					</p>
				) : details.data && !details.isFetching ? (
					<TimingEditor {...props} details={details.data} onSaved={handleSaved} />
				) : (
					<p role="status" className="text-sm text-muted-foreground">
						{t("Loading…")}
					</p>
				)}
			</PopoverContent>
		</Popover>
	);
};
