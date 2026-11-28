import Link from "next/link";
import { DangerZone } from "@/components/household/DangerZone";
import { HomeAssistantCard } from "@/components/household/HomeAssistantCard";
import { InvitesCard } from "@/components/household/InvitesCard";
import { JoinCard } from "@/components/household/JoinCard";
import { MembersCard } from "@/components/household/MembersCard";
import { SettingsCard } from "@/components/household/SettingsCard";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { PushNotifications } from "@/components/PushNotifications";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { DEFAULT_LANGUAGE } from "@/lib/i18nConfig";
import { getServerT } from "@/lib/i18nServer";
import { getHouseholdContext } from "@/lib/serverAuth";

export const dynamic = "force-dynamic";

type Props = {
	params: Promise<{ householdId: string }>;
};

export default async function HouseholdPage({ params }: Props) {
	const { householdId } = await params;
	const { session, userId, membership } = await getHouseholdContext(householdId);
	const t = await getServerT(session.user.language ?? DEFAULT_LANGUAGE);

	return (
		<PageShell size="lg">
			<PageHeader
				eyebrow={t("tskr")}
				title={t("Household")}
				description={t("Manage settings, members, and invite codes.")}
				backHref={`/${householdId}`}
				backLabel={t("Back to dashboard")}
				backText={t("Dashboard")}
				user={session.user}
				household={{ id: householdId, role: membership.role }}
			/>

			{membership.role === "DICTATOR" && (
				<Card>
					<CardHeader>
						<CardTitle className="text-xl">{t("General")}</CardTitle>
						<CardDescription>{t("Update household settings and manage deletion.")}</CardDescription>
					</CardHeader>
					<CardContent className="space-y-8">
						<SettingsCard householdId={householdId} canManage={true} variant="section" />

						<DangerZone householdId={householdId} canDelete={membership.role === "DICTATOR"} variant="section" />
					</CardContent>
				</Card>
			)}

			{membership.role !== "DOER" ? (
				<MembersCard
					householdId={householdId}
					currentUserId={userId}
					canManageMembers={membership.role === "DICTATOR"}
				/>
			) : null}

			<Card id="device-notifications">
				<CardHeader>
					<div className="flex flex-col items-start gap-4 sm:flex-row sm:justify-between">
						<div className="min-w-0 flex-1 space-y-1.5">
							<CardTitle className="text-xl">{t("Notifications")}</CardTitle>
							<CardDescription>{t("Enable push notifications on this device.")}</CardDescription>
							<Link className="text-sm underline underline-offset-4" href={`/${householdId}/settings`}>
								{t("Notification preferences")}
							</Link>
						</div>
						<PushNotifications householdId={householdId} variant="section" />
					</div>
				</CardHeader>
			</Card>

			{membership.role !== "DOER" ? <HomeAssistantCard key={householdId} householdId={householdId} /> : null}

			<InvitesCard householdId={householdId} canInvite={membership.role === "DICTATOR"} />

			<JoinCard />
		</PageShell>
	);
}
