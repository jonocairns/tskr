"use client";

import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { focusRadioGroup } from "@/components/ui/ChipRadioGroup";
import { useTranslation } from "@/lib/i18nClient";

export const linkButtonClassName =
	"inline-flex min-h-11 items-center gap-1 text-sm underline decoration-muted-foreground underline-offset-4 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8";

export type DefaultableTag = "default" | "suggested" | "custom" | null;

// A value in words with a default or suggested tag, then Change. Expanded, it shows the field's options and a Hide
// options button. Use default appears only when the value is suggested or custom.
export const DefaultableField = ({
	value,
	tag,
	onUseDefault,
	help,
	helpId,
	children,
	defaultExpanded = false,
	expanded: controlledExpanded,
	onExpandedChange,
	disabled = false,
}: {
	value: ReactNode;
	tag: DefaultableTag;
	onUseDefault?: () => void;
	help?: ReactNode;
	helpId?: string;
	children: ReactNode;
	defaultExpanded?: boolean;
	// Controlled when given, so an error on Save can open the field.
	expanded?: boolean;
	onExpandedChange?: (expanded: boolean) => void;
	disabled?: boolean;
}) => {
	const { t } = useTranslation();
	const id = useId();
	const panelId = `${id}-options`;
	const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
	const expanded = controlledExpanded ?? uncontrolledExpanded;
	const setExpanded = (next: boolean) => {
		setUncontrolledExpanded(next);
		onExpandedChange?.(next);
	};
	const changeRef = useRef<HTMLButtonElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const focusAfter = useRef<"panel" | "change" | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: focus moves once the panel has opened or closed.
	useEffect(() => {
		if (focusAfter.current === "panel") focusRadioGroup(panelRef.current);
		if (focusAfter.current === "change") changeRef.current?.focus();
		focusAfter.current = null;
	}, [expanded]);
	return (
		<div className="grid gap-1">
			<div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
				<span>{value}</span>
				{tag === "default" ? (
					<span className="rounded-full bg-muted px-2 py-px text-xs text-muted-foreground">{t("default")}</span>
				) : tag === "suggested" ? (
					<span className="rounded-full bg-sky-100 px-2 py-px text-xs text-sky-900 dark:bg-sky-950 dark:text-sky-200">
						{t("suggested")}
					</span>
				) : null}
				{!expanded && !disabled ? (
					<button
						ref={changeRef}
						type="button"
						className={linkButtonClassName}
						aria-expanded={false}
						aria-controls={panelId}
						onClick={() => {
							focusAfter.current = "panel";
							setExpanded(true);
						}}
					>
						{t("Change")}
					</button>
				) : null}
				{(tag === "suggested" || tag === "custom") && onUseDefault && !disabled ? (
					<button type="button" className={linkButtonClassName} onClick={onUseDefault}>
						{t("Use default")}
					</button>
				) : null}
			</div>
			{help ? (
				<p id={helpId} className="text-xs text-muted-foreground">
					{help}
				</p>
			) : null}
			{expanded ? (
				<div ref={panelRef} id={panelId} className="mt-2 grid gap-2 rounded-lg border p-3">
					{children}
					<button
						type="button"
						className={`${linkButtonClassName} w-fit`}
						aria-expanded={true}
						aria-controls={panelId}
						onClick={() => {
							focusAfter.current = "change";
							setExpanded(false);
						}}
					>
						<ChevronDownIcon aria-hidden="true" className="size-4" />
						{t("Hide options")}
					</button>
				</div>
			) : null}
		</div>
	);
};
