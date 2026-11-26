CREATE TABLE "TaskReminder" (
    "taskId" TEXT NOT NULL PRIMARY KEY,
    "mode" TEXT NOT NULL,
    "explicitAt" DATETIME,
    "minutesBeforeDeadline" INTEGER,
    "cycleDay" INTEGER,
    "cycleTime" TEXT,
    "openRecipientMemberId" TEXT,
    CONSTRAINT "TaskReminder_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AssignedTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "NotificationPreference" (
    "membershipId" TEXT NOT NULL PRIMARY KEY,
    "taskReminders" BOOLEAN NOT NULL DEFAULT false,
    "householdActivity" BOOLEAN NOT NULL DEFAULT true,
    "quietFrom" TEXT,
    "quietUntil" TEXT,
    CONSTRAINT "NotificationPreference_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "HouseholdMember" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ScheduledPushDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "membershipId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "scheduledAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL,
    "attemptedAt" DATETIME,
    "retryAt" DATETIME,
    CONSTRAINT "ScheduledPushDelivery_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "HouseholdMember" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ScheduledPushItem" (
    "membershipId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "logicalKey" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    PRIMARY KEY ("membershipId", "kind", "logicalKey"),
    CONSTRAINT "ScheduledPushItem_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "ScheduledPushDelivery" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ScheduledPushDevice" (
    "deliveryId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    PRIMARY KEY ("deliveryId", "subscriptionId"),
    CONSTRAINT "ScheduledPushDevice_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "ScheduledPushDelivery" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ScheduledPushDelivery_membershipId_kind_scheduledAt_key" ON "ScheduledPushDelivery"("membershipId", "kind", "scheduledAt");
CREATE INDEX "ScheduledPushDelivery_status_attemptedAt_idx" ON "ScheduledPushDelivery"("status", "attemptedAt");
CREATE INDEX "ScheduledPushItem_deliveryId_idx" ON "ScheduledPushItem"("deliveryId");
