"use client";

import { CalendarIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";
import { WeekViewMemberSelector } from "@/components/WeekViewMemberSelector";
import { type DateFormat, formatDate } from "@/lib/formatDate";
import { buildTasksHref, type TasksTab } from "@/lib/tasks/href";
import { addDaysInTimeZone, formatDateInTimeZoneForInput } from "@/lib/timeZones";
import { cn } from "@/lib/utils";
import { WEEK_VIEW_PRESETS, type WeekViewPreset, type WeekViewRange } from "@/lib/week-view/buildTimeline";
import { getWeekViewMemberCookieName } from "@/lib/week-view/memberFilter";

type Props = {
	tab: TasksTab;
	rangeParams: { preset: string | null; from: string | null; to: string | null };
	dateFormat: DateFormat;
	householdId: string;
	members: { id: string; label: string }[];
	range: WeekViewRange;
	selectedUserId: string;
	timeZone: string;
	labels: {
		member: string;
		dateRange: string;
		from: string;
		to: string;
		apply: string;
		presets: Record<WeekViewPreset, string>;
	};
};

export const WeekViewRangeControls = ({
	tab,
	rangeParams,
	dateFormat,
	householdId,
	members,
	range,
	selectedUserId,
	timeZone,
	labels,
}: Props) => {
	const router = useRouter();
	const [isPending, startTransition] = useTransition();
	const [isPopoverOpen, setIsPopoverOpen] = useState(false);
	const fromInputRef = useRef<HTMLInputElement>(null);
	const toInputRef = useRef<HTMLInputElement>(null);

	const fromInput = formatDateInTimeZoneForInput(range.start, timeZone);
	const toInput = formatDateInTimeZoneForInput(addDaysInTimeZone(range.end, -1, timeZone), timeZone);
	const [draftFrom, setDraftFrom] = useState(fromInput);
	const [draftTo, setDraftTo] = useState(toInput);

	const navigate = (href: string) => {
		startTransition(() => {
			router.push(href);
		});
	};

	const onMemberChange = (nextUserId: string) => {
		// biome-ignore lint/suspicious/noDocumentCookie: Keep this preference compatible with browsers without the Cookie Store API.
		document.cookie = `${getWeekViewMemberCookieName(householdId)}=${encodeURIComponent(nextUserId)}; Path=/; Max-Age=31536000; SameSite=Lax`;
		if (nextUserId === selectedUserId) return;
		navigate(buildTasksHref(householdId, { tab, userId: nextUserId, ...rangeParams }));
	};

	const onPresetChange = (preset: WeekViewPreset) => {
		if (range.labelKey === preset) return;
		navigate(
			buildTasksHref(householdId, {
				tab,
				userId: selectedUserId,
				preset,
			}),
		);
	};

	const onCustomOpen = (open: boolean) => {
		if (open) {
			setDraftFrom(fromInput);
			setDraftTo(toInput);
		}
		setIsPopoverOpen(open);
	};

	const onApplyCustom = () => {
		if (!draftFrom || !draftTo) return;
		setIsPopoverOpen(false);
		navigate(
			buildTasksHref(householdId, {
				tab,
				userId: selectedUserId,
				from: draftFrom,
				to: draftTo,
			}),
		);
	};

	const rangeLabel = `${formatDate(range.start, { timeZone, dateFormat })} – ${formatDate(
		addDaysInTimeZone(range.end, -1, timeZone),
		{ timeZone, dateFormat },
	)}`;

	const openPicker = (input: HTMLInputElement | null) => {
		if (!input) {
			return;
		}

		input.focus();
		input.showPicker?.();
	};

	return (
		<div className="flex flex-col items-start gap-3 lg:flex-row lg:items-start lg:justify-between">
			<div className="min-w-0">
				{members.length > 1 ? (
					<WeekViewMemberSelector
						disabled={isPending}
						members={members}
						onChange={onMemberChange}
						selectedUserId={selectedUserId}
						srLabel={labels.member}
					/>
				) : (
					<span className="block truncate text-xl font-semibold">
						{members.find((member) => member.id === selectedUserId)?.label ?? ""}
					</span>
				)}
			</div>
			{tab === "done" ? (
				<div className="w-full min-w-0 lg:w-auto">
					{/* One scrolling row on phones (bleeding to the card edge) keeps 40px chips from wrapping. */}
					<div className="-mx-6 flex items-center gap-2 overflow-x-auto px-6 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:justify-end lg:overflow-visible lg:px-0">
						{WEEK_VIEW_PRESETS.map((option) => {
							const isActive = range.labelKey === option;
							return (
								<button
									key={option}
									type="button"
									onClick={() => onPresetChange(option)}
									disabled={isPending}
									className={cn(
										"inline-flex h-10 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
										isActive
											? "border-transparent bg-primary text-primary-foreground"
											: "border-border bg-transparent text-muted-foreground hover:border-foreground/30 hover:text-foreground",
									)}
								>
									{labels.presets[option]}
								</button>
							);
						})}
						<Popover open={isPopoverOpen} onOpenChange={onCustomOpen}>
							<PopoverTrigger asChild>
								<button
									type="button"
									aria-label={labels.dateRange}
									disabled={isPending}
									className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-dashed border-border px-3.5 text-[13px] font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
								>
									<CalendarIcon className="size-4" aria-hidden />
									<span>{rangeLabel}</span>
								</button>
							</PopoverTrigger>
							<PopoverContent align="end" className="w-auto min-w-[18rem]">
								<form
									onSubmit={(event) => {
										event.preventDefault();
										onApplyCustom();
									}}
									className="space-y-3"
								>
									<div className="space-y-1.5">
										<Label htmlFor="week-view-from">{labels.from}</Label>
										<div className="relative">
											<Input
												ref={fromInputRef}
												id="week-view-from"
												type="date"
												required
												value={draftFrom}
												onChange={(event) => setDraftFrom(event.target.value)}
												className="pr-10 [&::-webkit-calendar-picker-indicator]:opacity-0"
											/>
											<button
												type="button"
												aria-label={labels.from}
												className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
												onClick={() => openPicker(fromInputRef.current)}
											>
												<CalendarIcon className="size-4" aria-hidden />
											</button>
										</div>
									</div>
									<div className="space-y-1.5">
										<Label htmlFor="week-view-to">{labels.to}</Label>
										<div className="relative">
											<Input
												ref={toInputRef}
												id="week-view-to"
												type="date"
												required
												value={draftTo}
												onChange={(event) => setDraftTo(event.target.value)}
												className="pr-10 [&::-webkit-calendar-picker-indicator]:opacity-0"
											/>
											<button
												type="button"
												aria-label={labels.to}
												className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
												onClick={() => openPicker(toInputRef.current)}
											>
												<CalendarIcon className="size-4" aria-hidden />
											</button>
										</div>
									</div>
									<Button type="submit" className="w-full">
										{labels.apply}
									</Button>
								</form>
							</PopoverContent>
						</Popover>
					</div>
				</div>
			) : null}
		</div>
	);
};
