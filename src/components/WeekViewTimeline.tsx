"use client";

import { ClockIcon } from "lucide-react";
import type { ReactNode } from "react";

import { type TaskFact, TaskFacts, TaskIconTile, TaskPoints } from "@/components/TaskCardParts";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { formatDate, formatReadableDate, formatTime, type TimeFormat } from "@/lib/formatDate";
import { useTranslation } from "@/lib/i18nClient";
import { getTimeZoneDayNumber } from "@/lib/timeZones";
import { cn } from "@/lib/utils";
import type { WeekViewMember, WeekViewTimelineEntry } from "@/lib/week-view/buildTimeline";

type Props = {
	entries: WeekViewTimelineEntry[];
	header?: ReactNode;
	labels: { emptyTitle: string; emptyDescription: string };
	// A specific member's completions are all theirs, so their name is left off each row.
	selectedUserId: string;
	timeFormat: TimeFormat;
	timeZone: string;
};

type DayBucket = {
	dayNumber: number;
	occurredAt: string;
	entries: WeekViewTimelineEntry[];
};

const groupEntriesByDay = (entries: WeekViewTimelineEntry[], { timeZone }: { timeZone: string }) => {
	const buckets = new Map<number, DayBucket>();
	for (const entry of entries) {
		const dayNumber = getTimeZoneDayNumber(new Date(entry.occurredAt), timeZone);
		const existing = buckets.get(dayNumber);
		if (existing) {
			existing.entries.push(entry);
			continue;
		}
		buckets.set(dayNumber, {
			dayNumber,
			occurredAt: entry.occurredAt,
			entries: [entry],
		});
	}
	return Array.from(buckets.values());
};

const formatRelativeDayLabel = ({
	dayNumber,
	dateLabel,
	todayNumber,
	t,
}: {
	dayNumber: number;
	dateLabel: string;
	todayNumber: number;
	t: ReturnType<typeof useTranslation>["t"];
}) => {
	const diff = todayNumber - dayNumber;
	if (diff === 0) return t("Today");
	if (diff === 1) return t("Yesterday");
	if (diff > 1 && diff <= 7) return t("{{count}} days ago", { count: diff });
	if (diff === -1) return t("Tomorrow");
	if (diff < -1 && diff >= -7) return t("In {{count}} days", { count: Math.abs(diff) });
	return dateLabel;
};

export const WeekViewTimeline = ({ entries, header, labels, selectedUserId, timeFormat, timeZone }: Props) => {
	const { t } = useTranslation();
	const groups = groupEntriesByDay(entries, { timeZone });
	const todayNumber = getTimeZoneDayNumber(new Date(), timeZone);
	const currentYear = formatDate(new Date(), { timeZone, dateFormat: "YMD" }).slice(0, 4);

	return (
		<Card>
			{header ? <CardHeader>{header}</CardHeader> : null}
			<CardContent>
				{entries.length === 0 ? (
					<EmptyState title={labels.emptyTitle} description={labels.emptyDescription} />
				) : (
					<div className="space-y-6">
						{groups.map((group) => {
							const groupYear = formatDate(group.occurredAt, { timeZone, dateFormat: "YMD" }).slice(0, 4);
							const includeYear = groupYear !== currentYear;
							const friendlyDateLabel = formatReadableDate(group.occurredAt, { timeZone, includeYear });
							return (
								<DayGroup
									key={group.dayNumber}
									dayLabel={formatRelativeDayLabel({
										dayNumber: group.dayNumber,
										dateLabel: friendlyDateLabel,
										todayNumber,
										t,
									})}
									entries={group.entries}
									showCompleter={selectedUserId === "all"}
									timeFormat={timeFormat}
									timeZone={timeZone}
								/>
							);
						})}
					</div>
				)}
			</CardContent>
		</Card>
	);
};

const EmptyState = ({ title, description }: { title: string; description: string }) => (
	<div className="rounded-xl border border-dashed p-6 text-center">
		<p className="font-medium">{title}</p>
		<p className="mt-1 text-sm text-muted-foreground">{description}</p>
	</div>
);

type DayGroupProps = {
	dayLabel: string;
	entries: WeekViewTimelineEntry[];
	showCompleter: boolean;
	timeFormat: TimeFormat;
	timeZone: string;
};

const DayGroup = ({ dayLabel, entries, showCompleter, timeFormat, timeZone }: DayGroupProps) => {
	const { t } = useTranslation();
	// Points count once approved, matching the balance.
	const approvedPoints = entries
		.filter((entry) => entry.status === "APPROVED")
		.reduce((sum, entry) => sum + entry.points, 0);
	return (
		<section>
			<h2 className="flex items-baseline justify-between gap-3 font-semibold">
				<span>{dayLabel}</span>
				<span className="text-sm font-normal tabular-nums text-muted-foreground">
					{t("{{count}} done", { count: entries.length })} · {t("+{{points}}", { points: approvedPoints })}
				</span>
			</h2>
			<ol className="mt-1 divide-y divide-border/60">
				{entries.map((entry) => (
					<li key={entry.id}>
						<TimelineEntry entry={entry} showCompleter={showCompleter} timeFormat={timeFormat} timeZone={timeZone} />
					</li>
				))}
			</ol>
		</section>
	);
};

type TimelineEntryProps = {
	entry: WeekViewTimelineEntry;
	showCompleter: boolean;
	timeFormat: TimeFormat;
	timeZone: string;
};

const memberName = (member: WeekViewMember, unknown: string) => member.name ?? member.email ?? unknown;

const TimelineEntry = ({ entry, showCompleter, timeFormat, timeZone }: TimelineEntryProps) => {
	const { t } = useTranslation();
	const isPending = entry.status === "PENDING";
	// The task's assignee is who it belongs to now: logs don't record it at completion, and tasks can be reassigned,
	// so it reads as a present-tense "Assigned to", never as whose task it was. It is left off when it matches the
	// completer.
	const assignee =
		entry.assignedTo && entry.assignedTo.id !== entry.completedBy.id
			? memberName(entry.assignedTo, t("Unknown"))
			: null;
	const facts: TaskFact[] = [];
	if (isPending) {
		facts.push({
			key: "pending",
			content: t("Awaiting approval"),
			className: "whitespace-nowrap font-medium text-foreground/80",
		});
	}
	facts.push({
		key: "time",
		content: formatTime(entry.occurredAt, timeFormat, timeZone),
		className: "whitespace-nowrap",
	});
	if (showCompleter) {
		facts.push({ key: "who", content: memberName(entry.completedBy, t("Unknown")) });
	}
	if (assignee) {
		facts.push({ key: "assignee", content: t("Assigned to {{name}}", { name: assignee }) });
	}
	if (entry.assignedTaskId === null) {
		facts.push({ key: "kind", content: t("Quick log"), className: "whitespace-nowrap" });
	} else if (!entry.assignedTo) {
		facts.push({ key: "kind", content: t("Open"), className: "whitespace-nowrap" });
	}

	return (
		<div className="flex items-center gap-3 px-1 py-2.5">
			<TaskIconTile iconKey={entry.iconKey} />
			<div className="min-w-0 flex-1">
				<p className={cn("font-semibold wrap-anywhere", isPending && "text-muted-foreground")}>{entry.description}</p>
				<TaskFacts facts={facts} />
			</div>
			<TaskPoints points={entry.points} muted={isPending} />
			{isPending ? (
				<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center text-muted-foreground">
					<ClockIcon className="h-4 w-4" />
				</span>
			) : null}
		</div>
	);
};
