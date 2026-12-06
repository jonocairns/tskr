"use client";

import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { PresetIconGlyph } from "@/components/task-actions/presetIcons";
import { useTranslation } from "@/lib/i18nClient";
import type { PresetIconKey } from "@/lib/presetIcons";
import { cn } from "@/lib/utils";

// Shared by To do, Done and Manage so their cards and rows read the same. Spans only: a card may be a button,
// which allows phrasing content alone.

// Dots stay readable up to a week's worth of completions; larger targets use a count.
const MAX_PROGRESS_DOTS = 7;

export const raisedCardClassName =
	"flex w-full items-center gap-3 rounded-xl border border-raised-border bg-raised px-3 py-2.5 text-left shadow-sm";

export const tappableCardClassName =
	"group cursor-pointer transition hover:-translate-y-0.5 hover:border-primary/60 hover:bg-accent/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0";

// The dashed "add" tile that leads a list (Log one-off task, Add to quick log, Add task); use on an outline Button.
export const addTileClassName =
	"group flex h-auto min-h-14 w-full cursor-pointer items-center justify-start gap-3 rounded-xl border-dashed border-primary/40 bg-gradient-to-br from-primary/10 via-background to-background px-3 py-2.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary hover:from-primary/15 hover:shadow-md";

export const AddTileIcon = () => (
	<span
		aria-hidden="true"
		className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white transition-colors group-hover:bg-white/90"
	>
		<PlusIcon className="h-5 w-5 text-black" />
	</span>
);

export const TaskIconTile = ({ iconKey }: { iconKey: PresetIconKey | null }) => (
	<span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
		<PresetIconGlyph iconKey={iconKey} className="h-5 w-5 text-foreground" />
	</span>
);

export type TaskFact = { key: string; content: ReactNode; className?: string };

export const TaskFacts = ({ id, facts }: { id?: string; facts: TaskFact[] }) => (
	// Each fact carries a leading separator; the negative margin clips the one that starts a line.
	<span className="mt-0.5 block overflow-hidden text-xs font-normal text-muted-foreground">
		<span id={id} className="-ml-3 flex flex-wrap items-center gap-y-0.5">
			{facts.map((fact) => (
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
);

export const TaskPoints = ({ points, id, muted = false }: { points: number; id?: string; muted?: boolean }) => {
	const { t } = useTranslation();
	return (
		<span className={cn("shrink-0 text-sm font-semibold tabular-nums", muted && "text-muted-foreground")}>
			<span aria-hidden="true">{t("+{{points}}", { points })}</span>
			<span id={id} className="sr-only">
				{t("{{count}} points", { count: points })}
			</span>
		</span>
	);
};

export const ProgressDots = ({ progress, target }: { progress: number; target: number }) => {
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
