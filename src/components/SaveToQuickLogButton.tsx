"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/hooks/useToast";
import { useTranslation } from "@/lib/i18nClient";
import { trpc } from "@/lib/trpc/react";

export const SaveToQuickLogButton = ({ householdId, presetId }: { householdId: string; presetId: string }) => {
	const router = useRouter();
	const { toast } = useToast();
	const { t } = useTranslation();
	const save = trpc.presets.saveToQuickLog.useMutation({
		onSuccess: () => {
			toast({ title: t("Saved to Quick log"), variant: "success" });
			router.refresh();
		},
		onError: (error) => {
			toast({ title: t("Unable to save to Quick log"), description: error.message, variant: "destructive" });
			router.refresh();
		},
	});

	return (
		<Button
			type="button"
			variant="link"
			size="sm"
			className="h-auto justify-start whitespace-normal p-0 text-left text-xs"
			disabled={save.isPending || save.isSuccess}
			onClick={() => save.mutate({ householdId, id: presetId })}
		>
			{t("Save to Quick log")}
		</Button>
	);
};
