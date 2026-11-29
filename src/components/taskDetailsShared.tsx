"use client";

import type { inferRouterOutputs } from "@trpc/server";
import type { LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/Button";
import { SheetFooter } from "@/components/ui/Sheet";
import type { DateFormat, TimeFormat } from "@/lib/formatDate";
import type { RepeatRule } from "@/lib/taskDetailsForm";
import { formatPlainDate } from "@/lib/taskPickers";
import { reminderInputSchema } from "@/lib/taskReminders";
import { cn } from "@/lib/utils";
import type { AppRouter } from "@/server/routers/_app";

type RouterOutputs = inferRouterOutputs<AppRouter>;

export type TimingDetails = RouterOutputs["assignedTasks"]["timingDetails"];
export type TimingPreview = RouterOutputs["assignedTasks"]["previewTiming"];
export type TimingScope = "occurrence" | "series" | "flexible";

export type DetailsBodyProps = {
	details: TimingDetails;
	scope: TimingScope;
	householdId: string;
	id: string;
	label: string;
	dateFormat: DateFormat;
	timeFormat: TimeFormat;
	scopeSwitch: ReactNode;
	onDirtyChange: (dirty: boolean) => void;
	onSaved: () => void;
	onCancel: () => void;
	// Leaves through the discard rule when there are unsaved edits.
	onRequestScope: (scope: TimingScope, interval?: number) => void;
	onSkipped: () => void;
};

// One block of the task details sheet: a small uppercase heading and its controls, separated by a hairline.
export const DetailsBlock = ({
	icon: Icon,
	title,
	children,
	className,
	headingId,
}: {
	icon?: LucideIcon;
	title?: string;
	children: ReactNode;
	className?: string;
	headingId?: string;
}) => {
	const id = useId();
	const heading = headingId ?? `${id}-heading`;
	return (
		<section aria-labelledby={title ? heading : undefined} className={cn("border-t py-5 first:border-t-0", className)}>
			{title ? (
				<h3
					id={heading}
					className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
				>
					{Icon ? <Icon aria-hidden="true" className="size-3.5" /> : null}
					{title}
				</h3>
			) : null}
			{children}
		</section>
	);
};

// Reads the reminder controls rendered by `TaskReminderFields`. Returns undefined when unchanged and null when the
// entered values are incomplete.
export const readReminderInput = (form: HTMLFormElement, changed: boolean) => {
	if (!changed) return undefined;
	const data = new FormData(form);
	const parsed = reminderInputSchema.safeParse({
		mode: data.get("reminderMode"),
		local: data.get("reminderLocal"),
		minutes: Number(data.get("reminderMinutes")),
		day: Number(data.get("reminderDay")),
		time: data.get("reminderTime"),
		openRecipientMemberId: data.get("reminderRecipient") || null,
	});
	return parsed.success ? parsed.data : null;
};

export const memberName = (
	member: { user: { name: string | null; email: string | null } } | undefined,
	fallback: string,
) => member?.user.name ?? member?.user.email ?? fallback;

// The pinned footer: status, then Cancel and Save on one line at every width.
export const DetailsFooter = ({
	status,
	error = false,
	dirty,
	pending,
	onCancel,
	cancelLabel,
	saveLabel,
	extra,
}: {
	status: string;
	error?: boolean;
	dirty: boolean;
	pending: boolean;
	onCancel: () => void;
	cancelLabel: string;
	saveLabel?: string | null;
	extra?: ReactNode;
}) => {
	const id = useId();
	const statusId = `${id}-status`;
	const blocked = !dirty || pending;
	return (
		<SheetFooter>
			<span
				id={statusId}
				role="status"
				className={cn("min-w-0 flex-1 truncate text-xs", error ? "text-destructive" : "text-muted-foreground")}
			>
				{status}
			</span>
			{extra}
			<Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onCancel}>
				{cancelLabel}
			</Button>
			{saveLabel ? (
				<Button
					type="submit"
					className={cn("min-h-11 sm:min-h-9", blocked && "opacity-50")}
					aria-disabled={blocked || undefined}
					aria-describedby={blocked ? statusId : undefined}
					onClick={(event) => {
						if (blocked) event.preventDefault();
					}}
				>
					{saveLabel}
				</Button>
			) : null}
		</SheetFooter>
	);
};

type Translate = (key: string, options?: Record<string, unknown>) => string;

const ordinalSuffixes: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };
const ordinalRules = new Intl.PluralRules("en-US", { type: "ordinal" });
const ordinal = (day: number) => `${day}${ordinalSuffixes[ordinalRules.select(day)] ?? "th"}`;

// "Every Wednesday", "Every 2 weeks (Thursdays)", "Every month on the 31st": the day comes from the Due date.
export const formatRepeatRule = (rule: RepeatRule, t: Translate) => {
	switch (rule.kind) {
		case "daily":
			return t("Every day");
		case "weekly":
			return t("Every {{weekday}}", { weekday: formatPlainDate(weekdayDate(rule.weekday), { weekday: "long" }) });
		case "fortnightly":
			return t("Every 2 weeks ({{weekday}}s)", {
				weekday: formatPlainDate(weekdayDate(rule.weekday), { weekday: "long" }),
			});
		case "monthly":
			return t("Every month on the {{day}}", { day: ordinal(rule.day) });
		case "quarterly":
			return t("Every 3 months on the {{day}}", { day: ordinal(rule.day) });
		case "yearly":
			return t("Every year on {{date}}", { date: formatPlainDate(rule.date, { day: "numeric", month: "short" }) });
	}
};

// 2024-01-01 was a Monday, so ISO weekday n falls on 2024-01-0n.
const weekdayDate = (isoDay: number) => `2024-01-0${isoDay}`;
