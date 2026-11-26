ALTER TABLE "NotificationPreference" ADD COLUMN "recapFrequency" TEXT NOT NULL DEFAULT 'OFF';
ALTER TABLE "NotificationPreference" ADD COLUMN "recapTime" TEXT NOT NULL DEFAULT '20:00';
ALTER TABLE "NotificationPreference" ADD COLUMN "recapDay" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "NotificationPreference" ADD COLUMN "recapFollowOpen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "NotificationPreference" ADD COLUMN "recapTimeZone" TEXT;
ALTER TABLE "NotificationPreference" ADD COLUMN "recapScheduleUpdatedAt" DATETIME;

ALTER TABLE "ScheduledPushDelivery" ADD COLUMN "periodKey" TEXT;
CREATE UNIQUE INDEX "ScheduledPushDelivery_membershipId_kind_periodKey_key" ON "ScheduledPushDelivery"("membershipId", "kind", "periodKey");
