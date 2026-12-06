"use client";

import { Loader2Icon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { BUCKET_WINDOW_SHORT } from "@/components/task-actions/utils";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { useTranslation } from "@/lib/i18nClient";
import type { DurationKey } from "@/lib/points";
import { getLocalizedDurationBuckets } from "@/lib/points";
import { cn } from "@/lib/utils";

type OneOffTaskModalProps = {
	open: boolean;
	onClose: () => void;
	defaultBucket: DurationKey;
	disabled: boolean;
	isPending: boolean;
	onSubmit: (label: string, bucket: DurationKey) => Promise<boolean>;
};

export const OneOffTaskModal = ({
	open,
	onClose,
	defaultBucket,
	disabled,
	isPending,
	onSubmit,
}: OneOffTaskModalProps) => {
	const { t } = useTranslation();
	const localizedBuckets = useMemo(() => getLocalizedDurationBuckets(t), [t]);
	const [taskLabel, setTaskLabel] = useState("");
	const [taskBucket, setTaskBucket] = useState<DurationKey>(defaultBucket);
	const { isPending: isSubmitPending, run: runSubmit, reset: resetSubmit } = useAsyncAction();

	useEffect(() => {
		if (!open) {
			setTaskLabel("");
			setTaskBucket(defaultBucket);
			resetSubmit();
		}
	}, [open, defaultBucket, resetSubmit]);

	const canSubmit = taskLabel.trim().length >= 2;
	const modalDisabled = disabled || isSubmitPending;
	const submitPending = isPending || isSubmitPending;

	const handleSubmit = async (): Promise<void> => {
		if (!canSubmit) {
			return;
		}

		await runSubmit(async () => {
			const success = await onSubmit(taskLabel, taskBucket);
			if (success) {
				onClose();
			}
		});
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				// A submission in flight finishes (and closes on success) before the sheet can be dismissed.
				if (!next && !isSubmitPending) {
					onClose();
				}
			}}
		>
			<DialogContent closeLabel={t("Close")} className="sm:max-w-md">
				<DialogTitle className="pr-10">{t("Log one-off task")}</DialogTitle>
				<div className="space-y-4">
					<div className="space-y-2">
						<Label htmlFor="one-off-task-name" className="text-xs text-muted-foreground">
							{t("Task name")}
						</Label>
						<Input
							id="one-off-task-name"
							placeholder={t("Name your task")}
							value={taskLabel}
							onChange={(event) => setTaskLabel(event.target.value)}
							disabled={modalDisabled}
							className="h-11 sm:h-9"
						/>
					</div>
					<div className="space-y-2">
						<p className="text-xs font-medium text-muted-foreground">{t("Bucket")}</p>
						<div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("Bucket")}>
							{localizedBuckets.map((bucket) => {
								const isSelected = taskBucket === bucket.key;
								return (
									<label
										key={bucket.key}
										className={cn(
											"flex w-full flex-col items-start rounded-lg border p-3 text-left transition",
											isSelected && "border-primary bg-primary/5",
											modalDisabled ? "pointer-events-none opacity-50" : "hover:border-primary",
										)}
									>
										<input
											type="radio"
											name="one-off-bucket"
											value={bucket.key}
											checked={isSelected}
											onChange={() => setTaskBucket(bucket.key)}
											className="sr-only"
											disabled={modalDisabled}
										/>
										<span className="text-sm font-semibold">{bucket.label}</span>
										<span className="text-xs text-muted-foreground">
											{t("{{points}} pts · {{window}}", {
												points: bucket.points,
												window: BUCKET_WINDOW_SHORT[bucket.key],
											})}
										</span>
									</label>
								);
							})}
						</div>
					</div>
					<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
						<Button type="button" variant="outline" className="h-11 sm:h-9" onClick={onClose} disabled={modalDisabled}>
							{t("Cancel")}
						</Button>
						<Button type="button" className="h-11 sm:h-9" onClick={handleSubmit} disabled={modalDisabled || !canSubmit}>
							{submitPending ? <Loader2Icon className="mr-2 h-4 w-4 animate-spin" /> : null}
							{t("Log one-off task")}
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
