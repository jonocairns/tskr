"use client";

import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useToast } from "@/hooks/useToast";
import { useTranslation } from "@/lib/i18nClient";
import { PRESET_LABEL_MAX_LENGTH, PRESET_LABEL_MIN_LENGTH } from "@/lib/presetInput";
import { trpc } from "@/lib/trpc/react";

type Props = {
	householdId: string;
	suggestions: { id: string; label: string }[];
};

export const QuickAddTask = ({ householdId, suggestions }: Props) => {
	const router = useRouter();
	const { t } = useTranslation();
	const { toast } = useToast();
	const inputId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const [name, setName] = useState("");
	const label = name.trim();
	const search = label.toLowerCase();
	const matches = search ? suggestions.filter((task) => task.label.toLowerCase().includes(search)).slice(0, 5) : [];
	const create = trpc.assignedTasks.createPersonal.useMutation({
		onSuccess: () => {
			setName("");
			inputRef.current?.focus();
			toast({ title: t("Added to your list"), variant: "success" });
			router.refresh();
		},
		onError: (error) => {
			toast({ title: t("Unable to add task"), description: error.message, variant: "destructive" });
			router.refresh();
		},
	});

	return (
		<form
			aria-label={t("Add task")}
			onSubmit={(event) => {
				event.preventDefault();
				if (label.length >= PRESET_LABEL_MIN_LENGTH && !create.isPending) {
					create.mutate({ householdId, label });
				}
			}}
			className="w-full max-w-lg space-y-2"
		>
			<Label htmlFor={inputId} className="sr-only">
				{t("Task name")}
			</Label>
			<div className="flex items-center gap-2">
				<Input
					id={inputId}
					ref={inputRef}
					value={name}
					onChange={(event) => setName(event.target.value)}
					placeholder={t("Task name")}
					maxLength={PRESET_LABEL_MAX_LENGTH}
					autoComplete="off"
					readOnly={create.isPending}
				/>
				<Button type="submit" disabled={label.length < PRESET_LABEL_MIN_LENGTH || create.isPending}>
					<PlusIcon aria-hidden="true" className="size-4" />
					{t("Add task")}
				</Button>
			</div>
			{matches.length > 0 ? (
				<ul className="space-y-1">
					{matches.map((task) => (
						<li key={task.id}>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								className="h-auto w-full justify-start whitespace-normal text-left"
								disabled={create.isPending}
								onClick={() => create.mutate({ householdId, presetId: task.id })}
							>
								{t("Use {{task}}", { task: task.label })}
							</Button>
						</li>
					))}
				</ul>
			) : null}
		</form>
	);
};
