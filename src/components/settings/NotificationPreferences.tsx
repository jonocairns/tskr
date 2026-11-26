"use client";

import Link from "next/link";
import { type FormEvent, useId } from "react";
import { RecapPreferences } from "@/components/settings/RecapPreferences";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { useToast } from "@/hooks/useToast";
import { useTranslation } from "@/lib/i18nClient";
import { trpc } from "@/lib/trpc/react";

export const NotificationPreferences = ({ householdId }: { householdId: string }) => {
	const { t } = useTranslation();
	const fieldId = useId();
	const { toast } = useToast();
	const utils = trpc.useUtils();
	const query = trpc.push.preferences.useQuery({ householdId });
	const save = trpc.push.updatePreferences.useMutation({
		onSuccess: (value) => {
			utils.push.preferences.setData({ householdId }, value);
			toast({ title: t("Notification preferences saved") });
		},
		onError: () => toast({ title: t("Unable to save notification preferences"), variant: "destructive" }),
	});
	const settings = query.data;
	const saveQuietHours = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const from = String(form.get("from") ?? "");
		const until = String(form.get("until") ?? "");
		if ((from || until) && (!from || !until || from === until)) {
			toast({ title: t("Enter two different times or clear both fields."), variant: "destructive" });
			return;
		}
		save.mutate({ householdId, quietHours: from && until ? { from, until } : null });
	};
	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-xl">{t("Notification preferences")}</CardTitle>
				<CardDescription>{t("These preferences apply to you in this household.")}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{settings ? (
					<>
						<label htmlFor={`${fieldId}-reminders`} className="flex w-fit items-center gap-3 text-sm">
							<Switch
								id={`${fieldId}-reminders`}
								checked={settings.taskReminders}
								disabled={save.isPending}
								onCheckedChange={(taskReminders) => save.mutate({ householdId, taskReminders })}
							/>
							{t("Task reminders")}
						</label>
						<label htmlFor={`${fieldId}-activity`} className="flex w-fit items-center gap-3 text-sm">
							<Switch
								id={`${fieldId}-activity`}
								checked={settings.householdActivity}
								disabled={save.isPending}
								onCheckedChange={(householdActivity) => save.mutate({ householdId, householdActivity })}
							/>
							{t("Household activity")}
						</label>
						<RecapPreferences
							key={JSON.stringify([
								settings.recapFrequency,
								settings.recapTime,
								settings.recapDay,
								settings.recapFollowOpen,
								settings.recapTimeZone,
							])}
							settings={settings}
							disabled={save.isPending}
							save={(recap) => save.mutate({ householdId, recap })}
						/>
						<form key={`${settings.quietFrom}/${settings.quietUntil}`} className="space-y-2" onSubmit={saveQuietHours}>
							<fieldset className="space-y-2" disabled={save.isPending}>
								<legend className="text-sm font-medium">{t("Quiet hours")}</legend>
								<p className="text-sm text-muted-foreground">
									{t("Scheduled notifications are skipped during quiet hours in {{zone}}.", {
										zone: settings.timeZone,
									})}
								</p>
								<div className="flex flex-wrap items-end gap-2">
									<label htmlFor={`${fieldId}-from`} className="grid gap-1 text-sm">
										{t("From")}
										<Input id={`${fieldId}-from`} name="from" type="time" defaultValue={settings.quietFrom ?? ""} />
									</label>
									<label htmlFor={`${fieldId}-until`} className="grid gap-1 text-sm">
										{t("Until")}
										<Input id={`${fieldId}-until`} name="until" type="time" defaultValue={settings.quietUntil ?? ""} />
									</label>
									<Button type="submit" size="sm">
										{t("Save quiet hours")}
									</Button>
								</div>
							</fieldset>
						</form>
					</>
				) : (
					<p role="status" className="text-sm text-muted-foreground">
						{query.isError ? t("Unable to load notification preferences") : t("Loading…")}
					</p>
				)}
				<Link className="text-sm underline underline-offset-4" href={`/${householdId}/household#device-notifications`}>
					{t("Manage notifications on this device")}
				</Link>
			</CardContent>
		</Card>
	);
};
