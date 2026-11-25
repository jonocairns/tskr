"use client";

import { useState } from "react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/Select";
import { useToast } from "@/hooks/useToast";
import { useTranslation } from "@/lib/i18nClient";
import { trpc } from "@/lib/trpc/react";

const openAssignee = "open";

export const HomeAssistantCard = ({ householdId }: { householdId: string }) => {
	const { t } = useTranslation();
	const { toast } = useToast();
	const utils = trpc.useUtils();
	const [presetId, setPresetId] = useState("");
	const [assigneeMemberId, setAssigneeMemberId] = useState(openAssignee);
	const list = trpc.homeAssistant.list.useQuery({ householdId });
	const create = trpc.homeAssistant.create.useMutation({
		gcTime: 0,
		onSuccess: () => {
			void utils.homeAssistant.list.invalidate({ householdId });
		},
		onError: () => {
			toast({ title: t("Unable to create integration"), variant: "destructive" });
		},
	});
	const revoke = trpc.homeAssistant.revoke.useMutation({
		onSuccess: (_, input) => {
			if (input.id === create.data?.id) create.reset();
			void utils.homeAssistant.list.invalidate({ householdId });
			toast({ title: t("Integration revoked") });
		},
		onError: () => {
			toast({ title: t("Unable to revoke integration"), variant: "destructive" });
		},
	});

	const presets = list.data?.presets ?? [];
	const members = list.data?.members ?? [];
	const selectedPreset = presets.find((preset) => preset.id === presetId);
	const validAssignee = assigneeMemberId === openAssignee || members.some((member) => member.id === assigneeMemberId);
	const issuedCredential = create.data?.credential;
	const canCreate = selectedPreset && validAssignee && !create.isPending && !issuedCredential;

	const copyCredential = async (credential: string) => {
		try {
			await navigator.clipboard.writeText(credential);
			toast({ title: t("Credential copied") });
		} catch {
			toast({ title: t("Select the credential to copy it manually."), variant: "destructive" });
		}
	};

	return (
		<Card role="region" aria-labelledby="home-assistant-heading">
			<CardHeader>
				<CardTitle id="home-assistant-heading" className="text-xl">
					{t("Home Assistant")}
				</CardTitle>
				<CardDescription>{t("Add a task to To do when a Home Assistant automation sends an event.")}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{list.isError ? <p role="alert">{t("Unable to load integrations.")}</p> : null}
				{list.isLoading ? <p role="status">{t("Loading…")}</p> : null}
				{list.data && presets.length === 0 ? (
					<p className="text-sm text-muted-foreground">{t("Add a shared Quick log item to set up an integration.")}</p>
				) : null}
				{presets.length > 0 ? (
					<form
						className="space-y-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (!canCreate) return;
							create.mutate({
								householdId,
								presetId,
								assigneeMemberId: assigneeMemberId === openAssignee ? null : assigneeMemberId,
							});
						}}
					>
						<div className="grid gap-3 sm:grid-cols-2">
							<div className="space-y-2">
								<Label htmlFor="home-assistant-task">{t("Shared task")}</Label>
								<Select value={selectedPreset?.id ?? ""} onValueChange={(value) => value && setPresetId(value)}>
									<SelectTrigger id="home-assistant-task">
										<SelectValue placeholder={t("Choose a task")} />
									</SelectTrigger>
									<SelectContent>
										{presets.map((preset) => (
											<SelectItem key={preset.id} value={preset.id}>
												{preset.label}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<div className="space-y-2">
								<Label htmlFor="home-assistant-assignee">{t("Assignee")}</Label>
								<Select
									value={validAssignee ? assigneeMemberId : ""}
									onValueChange={(value) => value && setAssigneeMemberId(value)}
								>
									<SelectTrigger id="home-assistant-assignee">
										<SelectValue placeholder={t("Choose an assignee")} />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value={openAssignee}>{t("Open")}</SelectItem>
										{members.map((member) => (
											<SelectItem key={member.id} value={member.id}>
												{member.name ?? t("Household member")}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						</div>
						<Button type="submit" disabled={!canCreate}>
							{t("Create integration")}
						</Button>
					</form>
				) : null}
				{issuedCredential ? (
					<div className="space-y-3 rounded-md border p-3">
						<Label htmlFor="home-assistant-credential">{t("Home Assistant credential")}</Label>
						<Input id="home-assistant-credential" className="font-mono" value={issuedCredential} readOnly />
						<p className="text-sm text-muted-foreground">
							{t("Copy this credential into Home Assistant’s secrets.yaml. Tskr shows it here only once.")}
						</p>
						<div className="flex flex-wrap gap-2">
							<Button type="button" variant="outline" onClick={() => void copyCredential(issuedCredential)}>
								{t("Copy credential")}
							</Button>
							<Button type="button" variant="ghost" onClick={() => create.reset()}>
								{t("Done")}
							</Button>
						</div>
					</div>
				) : null}
				{list.data?.integrations.length ? (
					<ul className="divide-y border-t">
						{list.data.integrations.map((integration) => (
							<li key={integration.id} className="flex items-center justify-between gap-3 py-3">
								<div className="min-w-0">
									<p className="wrap-break-word text-sm font-medium">
										{integration.taskLabel ?? t("Task unavailable")}
									</p>
									<p className="text-sm text-muted-foreground">
										{integration.isOpen
											? t("Open")
											: integration.assignee
												? (integration.assignee.name ?? t("Household member"))
												: t("Assignee unavailable")}
									</p>
									{integration.unavailable && integration.taskLabel !== null ? (
										<p className="text-sm text-muted-foreground">{t("Integration unavailable")}</p>
									) : null}
								</div>
								<AlertDialog>
									<AlertDialogTrigger asChild>
										<Button type="button" size="sm" variant="outline" disabled={revoke.isPending}>
											{t("Revoke")}
										</Button>
									</AlertDialogTrigger>
									<AlertDialogContent>
										<AlertDialogHeader>
											<AlertDialogTitle>{t("Revoke Home Assistant access?")}</AlertDialogTitle>
											<AlertDialogDescription>
												{t("This credential will stop working. Tasks already created will stay in Tskr.")}
											</AlertDialogDescription>
										</AlertDialogHeader>
										<AlertDialogFooter>
											<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
											<AlertDialogAction onClick={() => revoke.mutate({ householdId, id: integration.id })}>
												{t("Revoke")}
											</AlertDialogAction>
										</AlertDialogFooter>
									</AlertDialogContent>
								</AlertDialog>
							</li>
						))}
					</ul>
				) : null}
			</CardContent>
		</Card>
	);
};
