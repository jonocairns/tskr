"use client";

import { useRouter } from "next/navigation";
import { ToastAction } from "@/components/ui/Toast";
import { useToast } from "@/hooks/useToast";
import { useTranslation } from "@/lib/i18nClient";
import { trpc } from "@/lib/trpc/react";

export const LOG_UNDO_DURATION_MS = 8000;

export const useLogUndo = () => {
	const router = useRouter();
	const { toast } = useToast();
	const { t } = useTranslation();
	const utils = trpc.useUtils();
	const revertLog = trpc.logs.updateStatus.useMutation({
		onSuccess: () => {
			toast({ title: t("Entry reverted"), description: t("The points from this entry were removed.") });
			utils.logs.invalidate();
			router.refresh();
		},
		onError: (error) => {
			toast({
				title: t("Unable to undo"),
				description: error.message ?? t("Try again shortly."),
				variant: "destructive",
			});
			router.refresh();
		},
	});

	return (id: string, onUndone?: () => void) => {
		// The toast stays clickable during its exit animation.
		let undoRequested = false;
		return (
			<ToastAction
				altText={t("Undo from History")}
				onClick={() => {
					if (undoRequested) return;
					undoRequested = true;
					revertLog.mutate({ id, action: "revert" }, { onSuccess: () => onUndone?.() });
				}}
			>
				{t("Undo")}
			</ToastAction>
		);
	};
};
