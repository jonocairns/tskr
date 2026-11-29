"use client";

import { TRPCClientError } from "@trpc/client";
import {
	AlertTriangleIcon,
	BellIcon,
	CalendarIcon,
	CheckIcon,
	ClockIcon,
	EyeIcon,
	LockIcon,
	PlusIcon,
	RepeatIcon,
	SkipForwardIcon,
	TimerOffIcon,
	UserIcon,
	XIcon,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { DayPicker } from "@/components/DayPicker";
import { DefaultableField, linkButtonClassName } from "@/components/DefaultableField";
import { TaskReminderFields } from "@/components/TaskReminderFields";
import { TimeSelect } from "@/components/TimeSelect";
import {
	DetailsBlock,
	type DetailsBodyProps,
	DetailsFooter,
	formatRepeatRule,
	memberName,
	readReminderInput,
	type TimingPreview,
} from "@/components/taskDetailsShared";
import { Button } from "@/components/ui/Button";
import { ChipRadioGroup, focusRadioGroup } from "@/components/ui/ChipRadioGroup";
import { Input } from "@/components/ui/Input";
import { SheetBody } from "@/components/ui/Sheet";
import { useRelativeWhen } from "@/hooks/useRelativeWhen";
import { type AppErrorCode, isTaskTimingErrorCode } from "@/lib/appErrorCodes";
import { getAppErrorCode, getErrorMessage } from "@/lib/appErrors";
import { formatReadableDate, formatTime } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import {
	type AtChoice,
	decodeOccurrenceDraft,
	type ExpiresChoice,
	encodeOccurrenceDraft,
	getOccurrenceTimingForSave,
	getReminderSuggestion,
	getRepeatRule,
	getTimingProblems,
	type OccurrenceDraft,
	type ReminderSuggestionKind,
	type ShowChoice,
	sameOccurrenceDraft,
	type TimingField,
	type TimingProblem,
} from "@/lib/taskDetailsForm";
import {
	ANY_TIME,
	addDays,
	formatClockTime,
	formatPlainDate,
	getLocalNow,
	getTurnDayWindowStart,
	TIME_SUGGESTIONS,
} from "@/lib/taskPickers";
import type { ReminderInput } from "@/lib/taskReminders";
import { resolveTaskLocal, taskTimingSchema } from "@/lib/taskTiming";
import { createLatestRunner, getKeptOpeningOutcome, type KeptOpening } from "@/lib/taskTimingForm";
import { trpc } from "@/lib/trpc/react";
import { cn } from "@/lib/utils";

type FieldKey = TimingField | "who" | "reminder";
type FieldErrors = Partial<Record<FieldKey, string>>;

const PREVIEW_DELAY_MS = 400;
const ANNOUNCE_DELAY_MS = 600;
const OPEN = "open";
const FOLLOW = "follow";
const REPEAT_INTERVALS = {
	daily: 1440,
	weekly: 10080,
	fortnightly: 20160,
	monthly: 43200,
	quarterly: 129600,
	yearly: 525600,
};

const fieldForCode = (code: AppErrorCode | null): FieldKey | null => {
	switch (code) {
		case "TASK_TIMING_PAST_CUTOFF":
		case "TASK_TIMING_NEEDS_TIME":
		case "TASK_TIMING_PAST":
		case "TASK_TIMING_OUTSIDE_INTERVAL":
		case "TASK_TIMING_ORDER":
			return "by";
		case "TASK_TIMING_REMINDER_NEEDS_DEADLINE":
		case "TASK_TIMING_REMINDER_NEEDS_RECIPIENT":
			return "reminder";
		case "TASK_TIMING_MEMBERS":
		case "TASK_TIMING_NOT_REASSIGNABLE":
			return "who";
		default:
			return null;
	}
};

const FieldError = ({ id, children }: { id: string; children: ReactNode }) => (
	<p id={id} className="mt-2 flex items-start gap-1.5 text-sm text-destructive">
		<AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
		<span>{children}</span>
	</p>
);

const SummaryLine = ({ icon: Icon, children }: { icon: typeof CalendarIcon; children: ReactNode }) => (
	<li className="flex items-start gap-2.5 py-0.5">
		<Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
		<span>{children}</span>
	</li>
);

// Commits a picked date and time once it is complete, so a year still being typed doesn't count.
const LocalDateTimeField = ({
	label,
	value,
	onChange,
	describedBy,
	invalid,
}: {
	label: string;
	value: string | null;
	onChange: (local: string) => void;
	describedBy?: string;
	invalid?: boolean;
}) => {
	const id = useId();
	return (
		<label htmlFor={id} className="grid w-fit gap-1 text-sm">
			{label}
			<Input
				id={id}
				type="datetime-local"
				className="min-h-11 sm:min-h-9"
				defaultValue={value ?? ""}
				aria-describedby={describedBy}
				aria-invalid={invalid || undefined}
				onChange={(event) => {
					if (taskTimingSchema.shape.show.safeParse(event.target.value).success) onChange(event.target.value);
				}}
			/>
		</label>
	);
};

export const TaskOccurrenceEditor = ({
	details,
	householdId,
	label,
	dateFormat,
	timeFormat,
	scopeSwitch,
	onDirtyChange,
	onSaved,
	onCancel,
	onRequestScope,
	onSkipped,
}: DetailsBodyProps) => {
	const { t } = useTranslation();
	const fieldId = useId();
	const formRef = useRef<HTMLFormElement>(null);
	const utils = trpc.useUtils();
	// The editor is only rendered with an occurrence.
	const occurrence = details.occurrence as NonNullable<typeof details.occurrence>;
	const zone = occurrence.timeZone;
	const scheduled = details.isScheduled;
	const canManage = details.canManage;
	const editable = occurrence.canEdit;
	const use12Hour = timeFormat === "H12";
	const when = useRelativeWhen({ timeZone: zone, dateFormat, timeFormat });
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), 60_000);
		return () => clearInterval(timer);
	}, []);
	const localNow = getLocalNow(now, zone);
	const local = occurrence.local;
	const [initialDraft] = useState(() => decodeOccurrenceDraft(local, scheduled));
	const [draft, setDraft] = useState(initialDraft);
	// One turn keeps the opening it already has while Shows stays on the default (As planned).
	const kept: KeptOpening | null =
		scheduled && local.show
			? { local: local.show, timeZone: zone, cutoff: local.expires === null ? occurrence.timing.expiresAt : null }
			: null;
	const timing = getOccurrenceTimingForSave({ draft, initialDraft, initialLocal: local, scheduled, kept });
	const timingChanged = !sameOccurrenceDraft(draft, initialDraft);
	const resolve = (value: string) => resolveTaskLocal(value, zone);

	// Who: a one-off's fixed assignee (membership ID, or Open), or a turn's override.
	const members = details.assignmentMembers;
	const viewerMemberId = details.members.find((member) => member.userId === details.viewerUserId)?.id ?? null;
	const initialAssigneeMember = details.members.find((member) => member.userId === details.defaultAssigneeId);
	const initialWho = scheduled
		? occurrence.assignment?.override
			? (occurrence.assignment.override.memberId ?? OPEN)
			: FOLLOW
		: details.defaultAssigneeId
			? (initialAssigneeMember?.id ?? details.defaultAssigneeId)
			: OPEN;
	const [who, setWho] = useState(initialWho);
	const whoChanged = who !== initialWho;
	const canReassign = scheduled ? Boolean(occurrence.assignment?.canReassign) : canManage;

	// Reminder: the original fields for now, remounted when a suggestion is applied or undone.
	const [reminderInitial, setReminderInitial] = useState<ReminderInput>(occurrence.reminderInput);
	const [reminderKey, setReminderKey] = useState(0);
	const [reminderMode, setReminderMode] = useState(occurrence.reminderInput.mode);
	const [reminderChanged, setReminderChanged] = useState(false);
	// Counts edits inside the reminder fields, so each one refreshes the preview.
	const [reminderEdits, setReminderEdits] = useState(0);
	const [appliedSuggestion, setAppliedSuggestion] = useState<ReminderSuggestionKind | null>(null);
	// A turn whose completion is pending or approved won't send its reminder, so there is nothing to set.
	const doneTurn = scheduled && canManage && !editable && !occurrence.assignment?.canReassign;
	const canSetReminder = occurrence.canSetReminder && !doneTurn;

	const [errors, setErrors] = useState<FieldErrors>({});
	const [saveError, setSaveError] = useState<string | null>(null);
	const [announcement, setAnnouncement] = useState("");
	// Save problems are announced assertively; the summary's changes politely.
	const [alertText, setAlertText] = useState("");
	const [showsExpanded, setShowsExpanded] = useState(false);
	const [atOpen, setAtOpen] = useState(draft.at.kind !== "none");
	const [expiresOpen, setExpiresOpen] = useState(draft.expires.kind !== "none");
	const [confirmSkip, setConfirmSkip] = useState(false);
	const skipButtonRef = useRef<HTMLButtonElement>(null);
	const keepItRef = useRef<HTMLButtonElement>(null);
	const fieldRefs = useRef<Partial<Record<FieldKey, HTMLDivElement | null>>>({});

	const dirty = timingChanged || whoChanged || reminderChanged;
	useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

	const problems = editable ? getTimingProblems(timing, zone) : [];
	const problemFor = (field: TimingField) => problems.find((problem) => problem.field === field)?.problem ?? null;
	const shortWhen = (value: string) =>
		`${formatPlainDate(value.slice(0, 10), { weekday: "short" })} ${formatClockTime(value.slice(11, 16), use12Hour)}`;
	const problemText = (problem: TimingProblem) => {
		const values = {
			show: timing.show ? shortWhen(timing.show) : "",
			at: timing.at ? shortWhen(timing.at) : "",
			by: timing.by ? shortWhen(timing.by) : "",
			expires: timing.expires ? shortWhen(timing.expires) : "",
		};
		switch (problem) {
			case "showAfterDue":
				return t("Shows on To do ({{show}}) is after it's due ({{by}}). Pick an earlier show time.", values);
			case "showAfterPlanned":
				return t("Shows on To do ({{show}}) is after the planned time ({{at}}). Pick an earlier show time.", values);
			case "plannedAfterDue":
				return t("The planned time ({{at}}) is after it's due ({{by}}). Pick an earlier planned time.", values);
			case "closesBeforeDue":
				return t("Closes ({{expires}}) is before it's due ({{by}}). Pick a later time.", values);
			case "closesBeforePlanned":
				return t("Closes needs to be after the planned time. Pick a later time or remove the planned time.");
			case "closesBeforeShow":
				return t("Closes needs to be after it shows on To do. Pick a later time.");
		}
	};
	const errorFor = (field: FieldKey) => {
		const problem = field === "who" || field === "reminder" ? null : problemFor(field);
		return problem ? problemText(problem) : (errors[field] ?? null);
	};
	const errorId = (field: FieldKey) => `${fieldId}-${field}-error`;
	const describe = (field: FieldKey, ...ids: Array<string | undefined>) =>
		[errorFor(field) ? errorId(field) : undefined, ...ids].filter(Boolean).join(" ") || undefined;

	// Live preview: the server confirms the reminder's send time and recipient for the draft.
	const [preview, setPreview] = useState<TimingPreview | null>(null);
	const [previewStale, setPreviewStale] = useState(false);
	const buildInput = (reminder: ReminderInput | undefined) => ({
		householdId,
		id: occurrence.id,
		scope: "occurrence" as const,
		timing,
		reminder,
		...(whoChanged && !scheduled ? { defaultAssigneeMemberId: who === OPEN ? null : who } : {}),
		...(whoChanged && scheduled
			? { occurrenceAssignee: who === FOLLOW ? null : { memberId: who === OPEN ? null : who } }
			: {}),
	});
	const latestPreview = useRef<() => Promise<TimingPreview | null>>(async () => null);
	useEffect(() => {
		latestPreview.current = async () => {
			const form = formRef.current;
			if (!form || !dirty || problems.length) return null;
			const reminder = readReminderInput(form, reminderChanged);
			if (reminder === null || !taskTimingSchema.safeParse(timing).success) return null;
			try {
				return await utils.assignedTasks.previewTiming.fetch(buildInput(reminder), { retry: false, staleTime: 0 });
			} catch {
				return null;
			}
		};
	});
	const [previewRunner] = useState(() =>
		createLatestRunner<TimingPreview>({
			delayMs: PREVIEW_DELAY_MS,
			run: () => latestPreview.current(),
			onResult: (result) => {
				setPreview(result);
				setPreviewStale(false);
			},
		}),
	);
	useEffect(() => previewRunner.cancel, [previewRunner]);
	const draftKey = JSON.stringify([timing, who, reminderChanged, reminderKey, reminderEdits]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key captures every input the preview reads.
	useEffect(() => {
		if (!dirty) {
			previewRunner.cancel();
			setPreview(null);
			setPreviewStale(false);
			return;
		}
		setPreviewStale(true);
		previewRunner.schedule();
	}, [draftKey, dirty, previewRunner]);

	const save = trpc.assignedTasks.saveTiming.useMutation({
		onSuccess: onSaved,
		onError: (error) => {
			const code = getAppErrorCode(error);
			const message =
				error instanceof TRPCClientError && !error.data
					? t("Couldn't save. Check your connection and try again.")
					: code === "TASK_TIMING_PAST_CUTOFF"
						? t("This one closes before that time. Pick an earlier time, or add a closing time below.")
						: getErrorMessage(error, t, code);
			const field = isTaskTimingErrorCode(code) ? fieldForCode(code) : null;
			if (field) {
				setErrors({ [field]: message });
				setSaveError(null);
				focusField(field);
			} else {
				setSaveError(message);
			}
			setAlertText(message);
		},
	});
	const skip = trpc.assignedTasks.skipOccurrence.useMutation({
		onSuccess: onSkipped,
		onError: (error) => setSaveError(getErrorMessage(error, t)),
	});
	const pending = save.isPending || skip.isPending;

	const focusField = (field: FieldKey) => {
		if (field === "show") setShowsExpanded(true);
		if (field === "at") setAtOpen(true);
		if (field === "expires") setExpiresOpen(true);
		// Wait a frame so a newly opened section exists before moving focus into it.
		requestAnimationFrame(() => {
			const container = fieldRefs.current[field];
			if (!container) return;
			const radios = container.querySelector("input[type=radio]");
			if (radios) focusRadioGroup(container);
			else container.querySelector<HTMLElement>("input,select,button")?.focus();
		});
	};

	const update = (patch: Partial<OccurrenceDraft>) => {
		setErrors({});
		setSaveError(null);
		setDraft((current) => ({ ...current, ...patch }));
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!dirty || pending) return;
		if (problems.length) {
			const [first] = problems;
			setAlertText(t("{{count}} problems: {{first}}", { count: problems.length, first: problemText(first.problem) }));
			focusField(first.field);
			return;
		}
		const reminder = readReminderInput(event.currentTarget, reminderChanged);
		if (reminder === null) {
			const message = t("Check the reminder time and recipient.");
			setErrors({ reminder: message });
			setAlertText(message);
			focusField("reminder");
			return;
		}
		previewRunner.cancel();
		setSaveError(null);
		save.mutate(buildInput(reminder));
	};

	// Summary: the live sentence, built from the draft and confirmed by the preview.
	const savedReminder = occurrence.timing.reminder;
	// Until the first preview answers, the saved reminder is the best guess.
	const reminderPreview = dirty && preview ? (preview.timing?.reminder ?? null) : savedReminder;
	const opening = timing.show ? resolve(timing.show) : null;
	const sinceText = (date: Date) => {
		const sameDay = getLocalNow(date, zone).today === localNow.today;
		const time = formatTime(date, timeFormat, zone);
		return sameDay ? time : `${formatReadableDate(date, { timeZone: zone, dateFormat })}, ${time}`;
	};
	const whenOrSince = (date: Date) => (date <= now ? sinceText(date) : when(date));
	// "Any time" is stored as 23:59 and reads as the day alone.
	const dueWhen = (by: string) =>
		by.endsWith(`T${ANY_TIME}`) ? when(resolve(`${by.slice(0, 10)}T00:00`)) : when(resolve(by));
	const initialBy = local.by;
	const movedFrom =
		scheduled && initialBy && timing.by && timing.by.slice(0, 10) !== initialBy.slice(0, 10)
			? formatReadableDate(resolve(initialBy), { timeZone: zone, dateFormat })
			: null;
	const whoName = (value: string) =>
		value === OPEN
			? t("Open")
			: value === FOLLOW
				? memberName(
						details.members.find((member) => member.userId === occurrence.assignment?.assigneeId),
						t("Open"),
					)
				: memberName(
						details.members.find((member) => member.id === value),
						t("Former member"),
					);
	const reminderSentence = (() => {
		if (!reminderPreview?.at) return t("No reminder");
		const recipient = reminderPreview.recipient;
		if (!recipient)
			return t("Reminder {{when}}: choose who to remind when no one's assigned.", {
				when: whenOrSince(reminderPreview.at),
			});
		return recipient.memberId === viewerMemberId
			? t("Reminds you {{when}}", { when: whenOrSince(reminderPreview.at) })
			: t("Reminds {{name}} {{when}}", {
					name: recipient.name ?? recipient.email ?? t("Unknown"),
					when: whenOrSince(reminderPreview.at),
				});
	})();
	const dueText = timing.by ? t("Due {{when}}", { when: dueWhen(timing.by) }) : t("No due date");
	const showsText = opening
		? opening <= now
			? t("On To do since {{when}}", { when: sinceText(opening) })
			: t("Shows on To do {{when}}", { when: when(opening) })
		: null;
	const summaryLines: { icon: typeof CalendarIcon; text: ReactNode; plain: string }[] = [
		{
			icon: CalendarIcon,
			plain: dueText,
			text: (
				<>
					{dueText}
					{movedFrom ? (
						<span className="text-muted-foreground"> {t("(moved from {{date}})", { date: movedFrom })}</span>
					) : null}
				</>
			),
		},
		...(showsText ? [{ icon: EyeIcon, text: showsText, plain: showsText }] : []),
		...(timing.at
			? [{ icon: ClockIcon, plain: t("Planned {{when}}", { when: whenOrSince(resolve(timing.at)) }) }]
			: []
		).map((line) => ({ ...line, text: line.plain })),
		...(timing.expires
			? [{ icon: TimerOffIcon, plain: t("Closes {{when}}", { when: whenOrSince(resolve(timing.expires)) }) }]
			: []
		).map((line) => ({ ...line, text: line.plain })),
		...(scheduled
			? [
					{
						icon: UserIcon,
						plain: whoName(who),
						text: (
							<>
								{whoName(who)}
								{whoChanged ? (
									<span className="text-muted-foreground">
										{" "}
										{t("(instead of {{name}})", { name: whoName(initialWho) })}
									</span>
								) : null}
							</>
						),
					},
				]
			: []),
		...(canSetReminder || reminderPreview?.at
			? [{ icon: BellIcon, text: reminderSentence, plain: reminderSentence }]
			: []),
	];
	const summaryText = summaryLines.map((line) => line.plain).join(". ");
	// A polite region announces the changed sentence once the draft settles; the card itself isn't live.
	const announced = useRef(summaryText);
	useEffect(() => {
		if (!dirty || previewStale || summaryText === announced.current) return;
		const timer = setTimeout(() => {
			announced.current = summaryText;
			setAnnouncement(summaryText);
		}, ANNOUNCE_DELAY_MS);
		return () => clearTimeout(timer);
	}, [summaryText, dirty, previewStale]);

	// Due
	const plannedDate = initialDraft.dueDate ?? (local.at ?? local.show)?.slice(0, 10) ?? null;
	const dueBlock = editable ? (
		<div
			ref={(element) => {
				fieldRefs.current.by = element;
			}}
			className="grid gap-3"
		>
			<DayPicker
				legend={t("Due day")}
				value={draft.dueDate}
				today={localNow.today}
				start={scheduled ? getTurnDayWindowStart(localNow.today, plannedDate) : undefined}
				dateFormat={dateFormat}
				allowNone={!scheduled || !initialDraft.dueDate}
				markers={scheduled && initialDraft.dueDate ? { [initialDraft.dueDate]: t("planned") } : {}}
				describedBy={describe("by")}
				invalid={Boolean(errorFor("by"))}
				onChange={(date) => update({ dueDate: date, dueTime: date ? (draft.dueTime ?? ANY_TIME) : null })}
			/>
			{draft.dueDate ? (
				<TimeSelect
					legend={t("Due time")}
					value={draft.dueTime ?? ANY_TIME}
					suggestions={TIME_SUGGESTIONS.due}
					isToday={draft.dueDate === localNow.today}
					nowTime={localNow.time}
					use12Hour={use12Hour}
					describedBy={describe("by")}
					invalid={Boolean(errorFor("by"))}
					onChange={(time) => update({ dueTime: time })}
				/>
			) : null}
			{errorFor("by") ? <FieldError id={errorId("by")}>{errorFor("by")}</FieldError> : null}
		</div>
	) : (
		<p>{timing.by ? t("Due {{when}}", { when: dueWhen(timing.by) }) : t("No due date")}</p>
	);

	// Repeat
	const [otherRepeatOpen, setOtherRepeatOpen] = useState(false);
	const weekdayName = draft.dueDate ? formatPlainDate(draft.dueDate, { weekday: "long" }) : null;
	const seriesInterval = details.series?.interval;
	const repeatRule = scheduled && seriesInterval && plannedDate ? getRepeatRule(seriesInterval, plannedDate) : null;
	const repeatBlock =
		canManage && !scheduled && details.canCreateSeries && editable ? (
			<div className="grid gap-2">
				<ChipRadioGroup
					legend={t("Repeat")}
					value={otherRepeatOpen ? "other" : "none"}
					options={[
						{ value: "none", label: t("Doesn't repeat") },
						{ value: String(REPEAT_INTERVALS.daily), label: t("Every day") },
						{
							value: String(REPEAT_INTERVALS.weekly),
							label: weekdayName ? t("Every {{weekday}}", { weekday: weekdayName }) : t("Every week"),
						},
						{ value: "other", label: t("Other repeat…") },
					]}
					onChange={(value) => {
						if (value === "other") setOtherRepeatOpen(true);
						else if (value === "none") setOtherRepeatOpen(false);
						else onRequestScope("series", Number(value));
					}}
				/>
				{otherRepeatOpen ? (
					<ChipRadioGroup
						legend={t("Other repeat")}
						value={null}
						options={[
							{ value: String(REPEAT_INTERVALS.fortnightly), label: t("Every 2 weeks") },
							{ value: String(REPEAT_INTERVALS.monthly), label: t("Every month") },
							{ value: String(REPEAT_INTERVALS.quarterly), label: t("Every 3 months") },
							{ value: String(REPEAT_INTERVALS.yearly), label: t("Every year") },
						]}
						onChange={(value) => onRequestScope("series", Number(value))}
					/>
				) : null}
			</div>
		) : repeatRule ? (
			<p className="flex flex-wrap items-center gap-x-1.5">
				<span>{formatRepeatRule(repeatRule, t)}</span>
				{canManage && editable ? (
					<>
						<span aria-hidden="true">·</span>
						<button type="button" className={linkButtonClassName} onClick={() => onRequestScope("series")}>
							{t("Change in All upcoming")}
						</button>
					</>
				) : null}
			</p>
		) : null;

	// Who
	const memberLabel = (member: (typeof members)[number]) =>
		member.userId === details.viewerUserId
			? t("{{name}} (you)", { name: memberName(member, t("Unknown")) })
			: memberName(member, t("Unknown"));
	const formerSelected = who !== OPEN && who !== FOLLOW && !members.some((member) => member.id === who);
	const rotates = Boolean(details.series?.rotationMemberIds);
	const followName = occurrence.assignment?.override
		? null
		: memberName(
				details.members.find((member) => member.userId === occurrence.assignment?.assigneeId),
				t("Open"),
			);
	const whoBlock = !canManage ? null : canReassign ? (
		<div
			ref={(element) => {
				fieldRefs.current.who = element;
			}}
		>
			<ChipRadioGroup
				legend={t("Who")}
				value={who}
				describedBy={describe("who")}
				invalid={Boolean(errorFor("who"))}
				options={[
					...(scheduled
						? [
								{
									value: FOLLOW,
									label: rotates ? t("Follow the turns") : t("Follow the repeat"),
									sublabel: followName ?? undefined,
								},
							]
						: []),
					{ value: OPEN, label: t("Open") },
					...members.map((member) => ({ value: member.id, label: memberLabel(member) })),
					...(formerSelected ? [{ value: who, label: t("Former member"), disabled: true }] : []),
					...(scheduled
						? []
						: [{ value: "rotation", label: t("Take turns"), disabled: true, reason: t("needs a repeat") }]),
				]}
				onChange={(value) => {
					setErrors({});
					setWho(value);
				}}
			/>
			{errorFor("who") ? <FieldError id={errorId("who")}>{errorFor("who")}</FieldError> : null}
		</div>
	) : (
		<p>{whoName(initialWho)}</p>
	);

	// Shows on To do
	const defaultOpening = kept ? encodeOccurrenceDraft({ ...draft, show: { kind: "default" } }, true, kept).show : null;
	const keptOutcome = kept ? getKeptOpeningOutcome({ ...timing, show: null }, kept) : null;
	const showsHelp = (() => {
		if (draft.show.kind !== "default") return null;
		if (!scheduled) return null;
		if (keptOutcome === "kept" && kept) {
			const opens = resolve(kept.local);
			return opens <= now
				? t("Already on To do since {{when}}.", { when: sinceText(opens) })
				: t("Shows {{when}}, as planned.", { when: when(opens) });
		}
		if (!defaultOpening || !kept) return null;
		const day = formatReadableDate(resolve(defaultOpening), { timeZone: zone, dateFormat });
		if (keptOutcome === "beforeOpening") {
			return t("Will show from midnight on {{day}}, because the new due time is before {{opening}}.", {
				day,
				opening: shortWhen(kept.local),
			});
		}
		return t(
			"Will show from midnight on {{day}}, because the new time is after this one would have closed ({{cutoff}}).",
			{
				day,
				cutoff: kept.cutoff ? sinceText(kept.cutoff) : shortWhen(addDays(kept.local.slice(0, 10), 1)),
			},
		);
	})();
	const showValue = (choice: ShowChoice) => {
		switch (choice.kind) {
			case "default":
				return scheduled ? t("As planned") : t("Now");
			case "midnight":
				return t("From midnight on the due day");
			case "dayBefore":
				return choice.time
					? t("The day before from {{time}}", { time: formatClockTime(choice.time, use12Hour) })
					: t("The day before");
			case "date":
				return choice.local ? whenOrSince(resolve(choice.local)) : t("Pick a date and time");
		}
	};
	const passed = (value: string | null) => (value ? resolve(value) <= now : false);
	const needsDue = draft.dueDate ? null : t("Needs a due date");
	const dayBefore = draft.dueDate ? addDays(draft.dueDate, -1) : null;
	const showsField = editable ? (
		<div
			ref={(element) => {
				fieldRefs.current.show = element;
			}}
		>
			<DefaultableField
				value={showValue(draft.show)}
				tag={draft.show.kind === "default" ? "default" : "custom"}
				onUseDefault={() => update({ show: { kind: "default" } })}
				help={showsHelp}
				expanded={showsExpanded}
				onExpandedChange={setShowsExpanded}
			>
				<ChipRadioGroup
					legend={t("Shows on To do")}
					value={draft.show.kind}
					describedBy={describe("show")}
					invalid={Boolean(errorFor("show"))}
					options={[
						{ value: "default", label: scheduled ? t("As planned") : t("Now") },
						{
							value: "midnight",
							label: t("From midnight on the due day"),
							disabled: Boolean(needsDue || passed(draft.dueDate && `${draft.dueDate}T00:00`)),
							reason: needsDue ?? t("Already passed"),
						},
						{
							value: "dayBefore",
							label: t("The day before"),
							disabled: Boolean(needsDue || (dayBefore && dayBefore < localNow.today)),
							reason: needsDue ?? t("Already passed"),
						},
						{ value: "date", label: t("Other date…") },
					]}
					onChange={(kind) =>
						update({
							show:
								kind === "dayBefore"
									? { kind, time: draft.show.kind === "dayBefore" ? draft.show.time : "18:00" }
									: kind === "date"
										? { kind, local: draft.show.kind === "date" ? draft.show.local : timing.show }
										: { kind: kind as "default" | "midnight" },
						})
					}
				/>
				{draft.show.kind === "dayBefore" && dayBefore ? (
					<TimeSelect
						legend={t("Shows from")}
						value={draft.show.time}
						suggestions={TIME_SUGGESTIONS.shows}
						isToday={dayBefore === localNow.today}
						nowTime={localNow.time}
						use12Hour={use12Hour}
						describedBy={describe("show")}
						invalid={Boolean(errorFor("show"))}
						onChange={(time) => update({ show: { kind: "dayBefore", time } })}
					/>
				) : null}
				{draft.show.kind === "date" ? (
					<LocalDateTimeField
						label={t("Shows on To do from")}
						value={draft.show.local}
						describedBy={describe("show")}
						invalid={Boolean(errorFor("show"))}
						onChange={(value) => update({ show: { kind: "date", local: value } })}
					/>
				) : null}
			</DefaultableField>
			{errorFor("show") ? <FieldError id={errorId("show")}>{errorFor("show")}</FieldError> : null}
		</div>
	) : (
		<p>{opening ? (opening <= now ? t("Since {{when}}", { when: sinceText(opening) }) : when(opening)) : t("Now")}</p>
	);

	// Planned time and Closes appear only once added, or when they already hold a value.
	const plannedField = (
		<div
			ref={(element) => {
				fieldRefs.current.at = element;
			}}
			className="grid gap-2"
		>
			<ChipRadioGroup
				legend={t("Planned time")}
				value={draft.at.kind === "none" ? null : draft.at.kind}
				describedBy={describe("at")}
				invalid={Boolean(errorFor("at"))}
				options={[
					{ value: "dueDay", label: t("On the due day"), disabled: Boolean(needsDue), reason: needsDue ?? undefined },
					{ value: "date", label: t("Other date…") },
				]}
				onChange={(kind) =>
					update({
						at:
							kind === "dueDay"
								? { kind, time: draft.at.kind === "dueDay" ? draft.at.time : null }
								: ({ kind: "date", local: timing.at } satisfies AtChoice),
					})
				}
			/>
			{draft.at.kind === "dueDay" && draft.dueDate ? (
				<TimeSelect
					legend={t("Planned for")}
					value={draft.at.time}
					suggestions={TIME_SUGGESTIONS.planned}
					isToday={draft.dueDate === localNow.today}
					nowTime={localNow.time}
					use12Hour={use12Hour}
					describedBy={describe("at")}
					invalid={Boolean(errorFor("at"))}
					onChange={(time) => update({ at: { kind: "dueDay", time } })}
				/>
			) : null}
			{draft.at.kind === "date" ? (
				<LocalDateTimeField
					label={t("Planned for")}
					value={draft.at.local}
					describedBy={describe("at")}
					invalid={Boolean(errorFor("at"))}
					onChange={(value) => update({ at: { kind: "date", local: value } })}
				/>
			) : null}
			{errorFor("at") ? <FieldError id={errorId("at")}>{errorFor("at")}</FieldError> : null}
			<button
				type="button"
				className={`${linkButtonClassName} w-fit`}
				onClick={() => {
					update({ at: { kind: "none" } });
					setAtOpen(false);
				}}
			>
				<XIcon aria-hidden="true" className="size-3.5" />
				{t("Remove planned time")}
			</button>
		</div>
	);
	const dueTimeText = draft.dueDate
		? draft.dueTime && draft.dueTime !== ANY_TIME
			? formatClockTime(draft.dueTime, use12Hour)
			: t("any time")
		: null;
	const closesAtDueReason = needsDue
		? needsDue
		: timing.at && timing.at === timing.by
			? t("It's planned for the due time")
			: timing.show && timing.show === timing.by
				? t("It shows at the due time")
				: null;
	const expiresValue = (choice: ExpiresChoice) =>
		choice.kind === "due"
			? t("When it's due ({{time}})", { time: dueTimeText ?? "" })
			: choice.kind === "date" && choice.local
				? whenOrSince(resolve(choice.local))
				: null;
	const closesField = (
		<div
			ref={(element) => {
				fieldRefs.current.expires = element;
			}}
			className="grid gap-2"
		>
			{expiresValue(draft.expires) ? <p>{expiresValue(draft.expires)}</p> : null}
			<ChipRadioGroup
				legend={t("Closes")}
				value={draft.expires.kind === "none" ? null : draft.expires.kind}
				describedBy={describe("expires", `${fieldId}-expires-help`)}
				invalid={Boolean(errorFor("expires"))}
				options={[
					{
						value: "due",
						label: t("When it's due"),
						sublabel: dueTimeText ?? undefined,
						disabled: Boolean(closesAtDueReason),
						reason: closesAtDueReason ?? undefined,
					},
					{ value: "date", label: t("Other date…") },
				]}
				onChange={(kind) =>
					update({ expires: kind === "due" ? { kind: "due" } : { kind: "date", local: timing.expires } })
				}
			/>
			{draft.expires.kind === "date" ? (
				<LocalDateTimeField
					label={t("Closes at")}
					value={draft.expires.local}
					describedBy={describe("expires")}
					invalid={Boolean(errorFor("expires"))}
					onChange={(value) => update({ expires: { kind: "date", local: value } })}
				/>
			) : null}
			<p id={`${fieldId}-expires-help`} className="text-xs text-muted-foreground">
				{t("After this it leaves To do, done or not.")}
			</p>
			{errorFor("expires") ? <FieldError id={errorId("expires")}>{errorFor("expires")}</FieldError> : null}
			<button
				type="button"
				className={`${linkButtonClassName} w-fit`}
				onClick={() => {
					update({ expires: { kind: "none" } });
					setExpiresOpen(false);
				}}
			>
				<XIcon aria-hidden="true" className="size-3.5" />
				{t("Remove closing time")}
			</button>
		</div>
	);
	const addLinks =
		editable && (!atOpen || !expiresOpen) ? (
			<div className="flex flex-wrap items-center gap-x-2">
				{!atOpen ? (
					<button
						type="button"
						className={linkButtonClassName}
						onClick={() => {
							setAtOpen(true);
							update({ at: draft.dueDate ? { kind: "dueDay", time: null } : { kind: "date", local: null } });
							focusField("at");
						}}
					>
						<PlusIcon aria-hidden="true" className="size-3.5" />
						{t("Add a planned time")}
					</button>
				) : null}
				{!atOpen && !expiresOpen ? (
					<span aria-hidden="true" className="text-muted-foreground">
						·
					</span>
				) : null}
				{!expiresOpen ? (
					<button
						type="button"
						className={linkButtonClassName}
						onClick={() => {
							setExpiresOpen(true);
							update({ expires: closesAtDueReason ? { kind: "date", local: null } : { kind: "due" } });
							focusField("expires");
						}}
					>
						<PlusIcon aria-hidden="true" className="size-3.5" />
						{t("Add a closing time")}
					</button>
				) : null}
			</div>
		) : null;

	// Reminder, with one suggestion while it's off.
	const suggestion =
		!scheduled && canSetReminder && reminderMode === "OFF" && !appliedSuggestion
			? getReminderSuggestion({ timing, timeZone: zone, now, allowEveningBefore: false })
			: null;
	const suggestionLabel = (kind: ReminderSuggestionKind) => {
		switch (kind) {
			case "eveningBefore":
				return t("The evening before at {{time}}", { time: formatClockTime("20:00", use12Hour) });
			case "morning":
				return t("That morning at {{time}}", { time: formatClockTime("09:00", use12Hour) });
			case "evening":
				return t("At {{time}} that evening", { time: formatClockTime("20:00", use12Hour) });
			case "hourBefore":
				return t("1 hour before");
			case "halfHourBefore":
				return t("30 minutes before");
		}
	};
	const isOpenTask = scheduled ? who === OPEN || (who === FOLLOW && !occurrence.assignment?.assigneeId) : who === OPEN;
	const remountReminder = (next: ReminderInput) => {
		setReminderInitial(next);
		setReminderMode(next.mode);
		setReminderKey((key) => key + 1);
	};
	const reminderBlock = canSetReminder ? (
		<div
			ref={(element) => {
				fieldRefs.current.reminder = element;
			}}
			className="grid gap-2"
		>
			<TaskReminderFields
				key={reminderKey}
				bare
				initial={reminderInitial}
				scope="occurrence"
				members={details.members}
				isOpenTask={isOpenTask}
				requireRecipient={reminderChanged}
				canInherit={scheduled}
				recipientLabel={t("If no one's assigned, remind")}
				onModeChange={setReminderMode}
				onChange={() => {
					setErrors({});
					setReminderChanged(true);
					setReminderEdits((count) => count + 1);
				}}
			/>
			{appliedSuggestion ? (
				<p className="flex flex-wrap items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300">
					<CheckIcon aria-hidden="true" className="size-4" />
					{t("Added: {{reminder}}", { reminder: suggestionLabel(appliedSuggestion) })}
					<button
						type="button"
						className={linkButtonClassName}
						onClick={() => {
							setAppliedSuggestion(null);
							setReminderChanged(false);
							remountReminder(occurrence.reminderInput);
						}}
					>
						{t("Undo")}
					</button>
				</p>
			) : suggestion ? (
				<p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
					{t("Suggested:")}
					<button
						type="button"
						className="inline-flex min-h-11 items-center rounded-full border border-dashed px-3 text-sm text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground sm:min-h-8"
						onClick={() => {
							setAppliedSuggestion(suggestion.kind);
							setReminderChanged(true);
							remountReminder({
								mode: "DEADLINE",
								minutes: suggestion.minutes,
								openRecipientMemberId: isOpenTask ? viewerMemberId : null,
							});
						}}
					>
						{t("{{reminder}} · {{time}}", {
							reminder: suggestionLabel(suggestion.kind),
							time: formatTime(suggestion.at, timeFormat, zone),
						})}
					</button>
				</p>
			) : !scheduled && reminderMode === "OFF" && !timing.by ? (
				<p className="text-xs text-muted-foreground">{t("Add a due date to get a suggested reminder.")}</p>
			) : null}
			{errorFor("reminder") ? <FieldError id={errorId("reminder")}>{errorFor("reminder")}</FieldError> : null}
		</div>
	) : (
		<p className="text-sm text-muted-foreground">
			{doneTurn ? t("No reminder will be sent: it's done.") : t("No reminder will be sent for this one.")}
		</p>
	);

	// Skip, for one scheduled turn.
	const turnDate = plannedDate
		? formatReadableDate(resolve(`${plannedDate}T12:00`), { timeZone: zone, dateFormat })
		: "";
	const skipReasonId = `${fieldId}-skip-reason`;
	const assigneeName = whoName(initialWho === FOLLOW ? FOLLOW : initialWho);
	const skipBody =
		initialWho === OPEN || (initialWho === FOLLOW && !occurrence.assignment?.assigneeId)
			? t("It leaves To do.")
			: rotates && initialWho === FOLLOW
				? t("It leaves To do and no one needs to do it. {{name}}'s turn is skipped.", { name: assigneeName })
				: t("It leaves To do. {{name}} won't need to do it.", { name: assigneeName });
	useEffect(() => {
		if (confirmSkip) keepItRef.current?.focus();
	}, [confirmSkip]);
	const skipBlock =
		scheduled && editable && canManage ? (
			confirmSkip ? (
				<div className="rounded-lg border border-destructive/60 bg-destructive/10 p-3 text-sm">
					<p className="font-semibold">{t("Skip {{task}} on {{date}}?", { task: label, date: turnDate })}</p>
					<p className="mt-1">
						{skipBody} <strong>{t("You can't undo a skip.")}</strong>
					</p>
					<div className="mt-3 flex gap-2">
						<Button
							ref={keepItRef}
							type="button"
							variant="outline"
							className="min-h-11 sm:min-h-9"
							disabled={pending}
							onClick={() => {
								setConfirmSkip(false);
								requestAnimationFrame(() => skipButtonRef.current?.focus());
							}}
						>
							{t("Keep it")}
						</Button>
						<Button
							type="button"
							variant="destructive"
							className="min-h-11 sm:min-h-9"
							disabled={pending}
							onClick={() => {
								previewRunner.cancel();
								skip.mutate({ householdId, id: occurrence.id });
							}}
						>
							{t("Skip it")}
						</Button>
					</div>
				</div>
			) : (
				<div className="grid gap-1.5">
					<Button
						ref={skipButtonRef}
						type="button"
						variant="outline"
						className={cn("min-h-11 w-fit sm:min-h-9", dirty && "border-dashed opacity-60")}
						aria-disabled={dirty || undefined}
						aria-describedby={dirty ? skipReasonId : undefined}
						onClick={() => {
							if (!dirty) setConfirmSkip(true);
						}}
					>
						{t("Skip {{date}}", { date: turnDate })}
					</Button>
					{dirty ? (
						<p id={skipReasonId} className="text-xs text-muted-foreground">
							{t("Save or cancel your changes first.")}
						</p>
					) : null}
				</div>
			)
		) : null;

	const lockedBanner =
		canManage && !editable ? (
			<div className="mt-3 flex items-start gap-2.5 rounded-lg border bg-muted/40 p-3 text-sm">
				<LockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
				<p>
					{occurrence.canSetReminder
						? t("This one has already been marked done, so its time can't change (even if that's undone).")
						: t("This one is no longer on To do, so it can't change.")}
					{scheduled ? ` ${t("To change future ones, use All upcoming.")}` : null}
				</p>
			</div>
		) : null;

	const canChangeAnything = editable || canReassign || canSetReminder;
	const status = pending
		? t("Saving…")
		: (saveError ?? (!canChangeAnything ? t("Nothing to change") : dirty ? t("Unsaved changes") : t("No changes")));

	return (
		<form ref={formRef} className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit} aria-label={t("Task details")}>
			<SheetBody>
				{scopeSwitch}
				<ul
					aria-busy={previewStale}
					className={cn("mt-3 rounded-lg border bg-muted/40 px-3.5 py-3 text-sm", previewStale && "opacity-80")}
				>
					{summaryLines.map((line, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: the lines have a fixed order.
						<SummaryLine key={index} icon={line.icon}>
							{line.text}
						</SummaryLine>
					))}
				</ul>
				<p className="sr-only" aria-live="polite">
					{announcement}
				</p>
				{lockedBanner}
				<fieldset disabled={pending} className="min-w-0">
					<DetailsBlock icon={CalendarIcon} title={t("Due")}>
						{dueBlock}
					</DetailsBlock>
					{repeatBlock ? (
						<DetailsBlock icon={RepeatIcon} title={t("Repeat")}>
							{repeatBlock}
						</DetailsBlock>
					) : null}
					{whoBlock ? (
						<DetailsBlock icon={UserIcon} title={t("Who")}>
							{whoBlock}
						</DetailsBlock>
					) : null}
					<DetailsBlock icon={EyeIcon} title={t("Shows on To do")}>
						{showsField}
					</DetailsBlock>
					{atOpen && editable ? (
						<DetailsBlock icon={ClockIcon} title={t("Planned time")}>
							{plannedField}
						</DetailsBlock>
					) : null}
					{expiresOpen && editable ? (
						<DetailsBlock icon={TimerOffIcon} title={t("Closes")}>
							{closesField}
						</DetailsBlock>
					) : null}
					{addLinks ? <DetailsBlock>{addLinks}</DetailsBlock> : null}
					<DetailsBlock icon={BellIcon} title={t("Reminder")}>
						{reminderBlock}
					</DetailsBlock>
					{skipBlock ? (
						<DetailsBlock icon={SkipForwardIcon} title={t("Skip")}>
							{skipBlock}
						</DetailsBlock>
					) : null}
				</fieldset>
			</SheetBody>
			<p className="sr-only" role="alert">
				{alertText}
			</p>
			<DetailsFooter
				status={status}
				error={Boolean(saveError)}
				dirty={dirty}
				pending={pending}
				onCancel={onCancel}
				cancelLabel={canChangeAnything ? t("Cancel") : t("Close")}
				saveLabel={canChangeAnything ? t("Save") : null}
				extra={
					!canChangeAnything && scheduled && canManage ? (
						<Button
							type="button"
							variant="outline"
							className="min-h-11 sm:min-h-9"
							onClick={() => onRequestScope("series")}
						>
							{t("All upcoming")}
						</Button>
					) : null
				}
			/>
		</form>
	);
};
