"use client";

import { CalendarClockIcon, CheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useId, useRef, useState } from "react";
import { TaskOccurrenceEditor } from "@/components/TaskOccurrenceEditor";
import { TaskTimingLegacyForm } from "@/components/TaskTimingLegacyForm";
import { memberName, type TimingDetails, type TimingScope } from "@/components/taskDetailsShared";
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
import { chipInputClassName } from "@/components/ui/ChipRadioGroup";
import {
	Sheet,
	SheetBody,
	SheetCloseButton,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/Sheet";
import { useRelativeWhen } from "@/hooks/useRelativeWhen";
import { getErrorMessage } from "@/lib/appErrors";
import { type DateFormat, formatReadableDate, type TimeFormat } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import { trpc } from "@/lib/trpc/react";
import { cn } from "@/lib/utils";

type Formats = { dateFormat: DateFormat; timeFormat: TimeFormat };
type Props = Formats & {
	householdId: string;
	id: string;
	label: string;
	// To do and Coming up rows open on the turn that was tapped; Manage opens All upcoming.
	entry?: "todo" | "manage";
	points?: number;
	// Completes the row the sheet was opened from. Only rows that can be completed pass it.
	onComplete?: () => void;
};

// The occurrence the sheet edits in Just [date], and the moment that turn is due, for labels.
const getTurnInstant = (occurrence: NonNullable<TimingDetails["occurrence"]>) =>
	occurrence.timing.dueAt ?? occurrence.timing.intendedAt ?? occurrence.timing.availableAt;

const getInitialScope = (details: TimingDetails, entry: Props["entry"]): TimingScope => {
	if (!details.occurrence) return "series";
	if (entry === "manage" && details.isScheduled && details.canManage) return "series";
	return details.isFlexible ? "flexible" : "occurrence";
};

// The redesigned editor covers one-offs and an approver's single turn; other views keep their original fields.
const usesOccurrenceEditor = (details: TimingDetails, scope: TimingScope) =>
	scope === "occurrence" &&
	Boolean(details.occurrence) &&
	(details.canManage || (!details.isScheduled && Boolean(details.occurrence?.canEdit)));

const ScopeSwitch = ({
	options,
	value,
	onChange,
}: {
	options: { value: TimingScope; label: string }[];
	value: TimingScope;
	onChange: (scope: TimingScope) => void;
}) => {
	const { t } = useTranslation();
	const name = useId();
	return (
		<fieldset data-scope-switch="">
			<legend className="sr-only">{t("Edit")}</legend>
			<div className="flex gap-0.5 rounded-lg bg-muted p-1">
				{options.map((option) => (
					<label
						key={option.value}
						className={cn(
							"relative flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-md px-3 text-center text-sm sm:min-h-10",
							"has-[:checked]:bg-background has-[:checked]:font-medium has-[:checked]:shadow-sm",
							"has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foreground",
						)}
					>
						<input
							type="radio"
							className={chipInputClassName}
							name={name}
							checked={value === option.value}
							onChange={() => onChange(option.value)}
						/>
						{option.label}
					</label>
				))}
			</div>
		</fieldset>
	);
};

const TaskDetailsContent = ({
	details,
	props,
	dirty,
	setDirty,
	requestExit,
	close,
	onSaved,
}: {
	details: TimingDetails;
	props: Props;
	dirty: boolean;
	setDirty: (dirty: boolean) => void;
	requestExit: (action: () => void) => void;
	close: () => void;
	onSaved: () => void;
}) => {
	const { t } = useTranslation();
	const { householdId, id, label, dateFormat, timeFormat, entry, points, onComplete } = props;
	const reasonId = useId();
	const [scope, setScope] = useState<TimingScope>(() => getInitialScope(details, entry));
	// A repeat chosen from a one-off's Repeat chips opens the repeat editor with that interval.
	const [conversionInterval, setConversionInterval] = useState<number | undefined>(undefined);
	const occurrence = details.occurrence;
	const zone = occurrence?.timeZone ?? details.timeZone;
	const when = useRelativeWhen({ timeZone: zone, dateFormat, timeFormat });
	const turnInstant = occurrence ? getTurnInstant(occurrence) : null;
	const shortDate = (value: Date) => formatReadableDate(value, { timeZone: zone, dateFormat });
	const turnDate = details.isScheduled && turnInstant ? shortDate(turnInstant) : null;
	const [now] = useState(() => new Date());
	const opened = !occurrence?.timing.availableAt || occurrence.timing.availableAt <= now;
	const locked = details.canManage && occurrence && !occurrence.canEdit;

	const switchScope = (next: TimingScope, interval?: number) => {
		if (next === scope && interval === conversionInterval) return;
		requestExit(() => {
			setDirty(false);
			setConversionInterval(next === "series" ? interval : undefined);
			setScope(next);
		});
	};

	const scopeOptions: { value: TimingScope; label: string }[] | null =
		!details.canManage || !occurrence
			? null
			: details.isScheduled
				? [
						{ value: "occurrence", label: turnDate ? t("Just {{date}}", { date: turnDate }) : t("Just this one") },
						{ value: "series", label: t("All upcoming") },
					]
				: details.isFlexible
					? [
							{ value: "flexible", label: t("Flexible cycle") },
							{ value: "series", label: t("Repeat on a calendar") },
						]
					: scope === "series"
						? [
								{ value: "occurrence", label: t("Doesn't repeat") },
								{ value: "series", label: t("Repeat on a calendar") },
							]
						: null;
	const scopeSwitch = scopeOptions ? (
		<ScopeSwitch options={scopeOptions} value={scope} onChange={(next) => switchScope(next)} />
	) : null;

	// The owner line: whose it is, and for a turn, its date and when it shows if it isn't on To do yet.
	const assigneeUserId = occurrence?.assignedToId ?? details.defaultAssigneeId;
	const assignee = details.members.find((member) => member.userId === assigneeUserId);
	const rotates = Boolean(details.series?.rotationMemberIds);
	const owner =
		scope === "series" && rotates
			? t("Takes turns")
			: !assigneeUserId
				? t("Open")
				: assigneeUserId === details.viewerUserId
					? rotates && scope !== "series"
						? t("Your turn")
						: t("Yours")
					: rotates && scope !== "series"
						? t("{{name}}'s turn", { name: memberName(assignee, t("Former member")) })
						: t("{{name}}'s", { name: memberName(assignee, t("Former member")) });
	const ownerParts = [
		scope !== "series" ? turnDate : null,
		owner,
		points === undefined ? null : t("{{count}} pts", { count: points }),
		scope !== "series" && !opened && occurrence?.timing.availableAt
			? t("Shows {{when}}", { when: when(occurrence.timing.availableAt) })
			: null,
	].filter(Boolean);

	const showComplete = Boolean(onComplete) && scope !== "series" && occurrence?.id === id && opened && !locked;
	const completeName = turnDate ? t("Complete {{date}}", { date: turnDate }) : t("Complete");

	const bodyProps = {
		details,
		scope,
		householdId,
		id,
		label,
		dateFormat,
		timeFormat,
		scopeSwitch,
		onDirtyChange: setDirty,
		onSaved,
		onCancel: close,
		onRequestScope: switchScope,
		onSkipped: onSaved,
	};

	return (
		<>
			<SheetHeader>
				<div className="min-w-0 flex-1 pt-1">
					<SheetTitle>{label}</SheetTitle>
					<p className="mt-1 text-xs text-muted-foreground">{ownerParts.join(" · ")}</p>
					{showComplete && dirty ? (
						<p id={reasonId} className="mt-1 hidden text-xs text-muted-foreground sm:block">
							{t("Save or cancel your changes to complete.")}
						</p>
					) : null}
				</div>
				{showComplete ? (
					<div className="flex shrink-0 flex-col items-center">
						<Button
							type="button"
							variant="outline"
							className={cn("min-h-11 sm:min-h-9", dirty && "border-dashed opacity-60")}
							aria-label={completeName}
							aria-disabled={dirty || undefined}
							aria-describedby={dirty ? reasonId : undefined}
							onClick={() => {
								if (dirty) return;
								close();
								onComplete?.();
							}}
						>
							<CheckIcon aria-hidden="true" />
							<span className="hidden sm:inline">{completeName}</span>
							<span className="sm:hidden">{t("Complete")}</span>
						</Button>
						{dirty ? (
							<span aria-hidden="true" className="mt-0.5 text-xs text-muted-foreground sm:hidden">
								{t("Save first")}
							</span>
						) : null}
						{dirty ? (
							<span id={reasonId} className="sr-only sm:hidden">
								{t("Save or cancel your changes to complete.")}
							</span>
						) : null}
					</div>
				) : null}
				<SheetCloseButton label={t("Close")} onClick={() => requestExit(close)} />
			</SheetHeader>
			{usesOccurrenceEditor(details, scope) ? (
				<TaskOccurrenceEditor key={scope} {...bodyProps} />
			) : (
				<TaskTimingLegacyForm
					key={`${scope}-${conversionInterval ?? ""}`}
					{...bodyProps}
					initialInterval={conversionInterval}
				/>
			)}
		</>
	);
};

export const TaskTimingDetails = (props: Props) => {
	const { householdId, id, label } = props;
	const { t } = useTranslation();
	const router = useRouter();
	const utils = trpc.useUtils();
	const [open, setOpen] = useState(false);
	const [dirty, setDirtyState] = useState(false);
	const dirtyRef = useRef(false);
	const setDirty = useCallback((value: boolean) => {
		dirtyRef.current = value;
		setDirtyState(value);
	}, []);
	const [pendingExit, setPendingExit] = useState<(() => void) | null>(null);
	const details = trpc.assignedTasks.timingDetails.useQuery(
		{ householdId, id },
		// A refetch while editing would replace the draft, so only opening the sheet loads fresh details.
		{ enabled: open, refetchOnWindowFocus: false, refetchOnReconnect: false },
	);
	const close = useCallback(() => {
		setDirty(false);
		setOpen(false);
	}, [setDirty]);
	// Every way out with unsaved edits asks first; without edits it just goes.
	const requestExit = useCallback((action: () => void) => {
		if (dirtyRef.current) setPendingExit(() => action);
		else action();
	}, []);
	const handleSaved = () => {
		close();
		void utils.assignedTasks.timingDetails.invalidate();
		router.refresh();
	};
	return (
		<Sheet
			open={open}
			onOpenChange={(next) => {
				if (next) setOpen(true);
				else requestExit(close);
			}}
		>
			<SheetTrigger asChild>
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
			</SheetTrigger>
			<SheetContent aria-describedby={undefined} onSwipeClose={() => requestExit(close)}>
				{details.data && !details.isFetching ? (
					<TaskDetailsContent
						details={details.data}
						props={props}
						dirty={dirty}
						setDirty={setDirty}
						requestExit={requestExit}
						close={close}
						onSaved={handleSaved}
					/>
				) : (
					<>
						<SheetHeader>
							<div className="min-w-0 flex-1 pt-1">
								<SheetTitle>{label}</SheetTitle>
							</div>
							<SheetCloseButton label={t("Close")} onClick={close} />
						</SheetHeader>
						<SheetBody>
							{details.isError ? (
								<p className="text-sm text-destructive" role="alert">
									{getErrorMessage(details.error, t)}
								</p>
							) : (
								<p role="status" className="text-sm text-muted-foreground">
									{t("Loading…")}
								</p>
							)}
						</SheetBody>
					</>
				)}
			</SheetContent>
			<AlertDialog open={pendingExit !== null} onOpenChange={(next) => !next && setPendingExit(null)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Discard your changes?")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("Your edits to {{task}} haven't been saved.", { task: label })}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("Keep editing")}</AlertDialogCancel>
						<AlertDialogAction
							onClick={() => {
								const action = pendingExit;
								setPendingExit(null);
								setDirty(false);
								action?.();
							}}
						>
							{t("Discard")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Sheet>
	);
};
