"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

// A side sheet on desktop (480 px from the right) and a full-height sheet with a drag handle on mobile.
// The header and footer stay pinned while the body scrolls.
const Sheet = DialogPrimitive.Root;
const SheetTrigger = DialogPrimitive.Trigger;
const SheetClose = DialogPrimitive.Close;
const SheetPortal = DialogPrimitive.Portal;

const SheetOverlay = React.forwardRef<
	React.ComponentRef<typeof DialogPrimitive.Overlay>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Overlay ref={ref} className={cn("fixed inset-0 z-50 bg-black/60", className)} {...props} />
));
SheetOverlay.displayName = "SheetOverlay";

// How far the handle must be dragged down before the sheet asks to close.
const SWIPE_CLOSE_PX = 80;

type SheetContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
	// Called for a swipe down on the mobile drag handle; the caller decides whether closing is allowed.
	onSwipeClose?: () => void;
};

const SheetContent = React.forwardRef<React.ComponentRef<typeof DialogPrimitive.Content>, SheetContentProps>(
	({ className, children, onOpenAutoFocus, onSwipeClose, ...props }, ref) => {
		const dragStart = React.useRef<number | null>(null);
		return (
			<SheetPortal>
				<SheetOverlay />
				<DialogPrimitive.Content
					ref={ref}
					className={cn(
						"fixed inset-x-0 top-3 bottom-0 z-50 flex flex-col overflow-hidden rounded-t-2xl border-t bg-background text-foreground shadow-2xl outline-none",
						"sm:inset-y-0 sm:right-0 sm:left-auto sm:w-[480px] sm:max-w-full sm:rounded-none sm:border-t-0 sm:border-l",
						className,
					)}
					// Focus starts on the heading, so screen readers hear the task name before any control.
					onOpenAutoFocus={(event) => {
						onOpenAutoFocus?.(event);
						if (event.defaultPrevented) return;
						const title = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[data-sheet-title]");
						if (title) {
							event.preventDefault();
							title.focus();
						}
					}}
					{...props}
				>
					<div
						aria-hidden="true"
						className="flex shrink-0 touch-none justify-center pt-2 pb-1 sm:hidden"
						onPointerDown={(event) => {
							dragStart.current = event.clientY;
							event.currentTarget.setPointerCapture(event.pointerId);
						}}
						onPointerUp={(event) => {
							const start = dragStart.current;
							dragStart.current = null;
							if (start !== null && event.clientY - start > SWIPE_CLOSE_PX) onSwipeClose?.();
						}}
						onPointerCancel={() => {
							dragStart.current = null;
						}}
					>
						<span className="h-1 w-10 rounded-full bg-muted-foreground/50" />
					</div>
					{children}
				</DialogPrimitive.Content>
			</SheetPortal>
		);
	},
);
SheetContent.displayName = "SheetContent";

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		className={cn("flex shrink-0 items-start gap-2 border-b px-4 pt-2 pb-3 sm:px-5 sm:pt-4", className)}
		{...props}
	/>
);

const SheetTitle = React.forwardRef<
	React.ComponentRef<typeof DialogPrimitive.Title>,
	React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
	<DialogPrimitive.Title
		ref={ref}
		tabIndex={-1}
		data-sheet-title=""
		className={cn("text-lg font-semibold leading-tight outline-none", className)}
		{...props}
	/>
));
SheetTitle.displayName = "SheetTitle";

const SheetDescription = DialogPrimitive.Description;

const SheetCloseButton = ({ label, onClick }: { label: string; onClick?: () => void }) => (
	<button
		type="button"
		aria-label={label}
		onClick={onClick}
		className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground sm:size-9"
	>
		<XIcon aria-hidden="true" className="size-5" />
	</button>
);

// Keeps the control the member last touched at the same place on screen when content above it grows or shrinks.
// Chromium and Firefox anchor natively, but Safari does not, so the body measures and restores it itself.
const useScrollAnchor = () => {
	const containerRef = React.useRef<HTMLDivElement>(null);
	const contentRef = React.useRef<HTMLDivElement>(null);
	const anchor = React.useRef<{ element: Element; top: number } | null>(null);
	React.useEffect(() => {
		const container = containerRef.current;
		const content = contentRef.current;
		if (!container || !content || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			const current = anchor.current;
			if (!current?.element.isConnected) return;
			const top = current.element.getBoundingClientRect().top - container.getBoundingClientRect().top;
			const delta = top - current.top;
			if (Math.abs(delta) >= 1) container.scrollTop += delta;
		});
		observer.observe(content);
		return () => observer.disconnect();
	}, []);
	const remember = (event: React.SyntheticEvent) => {
		const container = containerRef.current;
		const target =
			event.target instanceof Element ? (event.target.closest("label,button,input") ?? event.target) : null;
		if (!container || !target) return;
		anchor.current = {
			element: target,
			top: target.getBoundingClientRect().top - container.getBoundingClientRect().top,
		};
	};
	return { containerRef, contentRef, remember };
};

const SheetBody = ({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) => {
	const { containerRef, contentRef, remember } = useScrollAnchor();
	return (
		<div
			ref={containerRef}
			className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
			onPointerDownCapture={remember}
			onFocusCapture={remember}
			{...props}
		>
			<div ref={contentRef} className={cn("px-4 pt-3 pb-4 sm:px-5", className)}>
				{children}
			</div>
		</div>
	);
};

const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
	<div
		className={cn(
			"sticky bottom-0 flex shrink-0 flex-nowrap items-center gap-2 border-t bg-background px-4 py-3 sm:px-5",
			className,
		)}
		{...props}
	/>
);

export {
	Sheet,
	SheetBody,
	SheetClose,
	SheetCloseButton,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetOverlay,
	SheetPortal,
	SheetTitle,
	SheetTrigger,
};
