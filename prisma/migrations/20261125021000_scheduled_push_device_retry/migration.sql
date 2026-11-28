ALTER TABLE "ScheduledPushDevice" ADD COLUMN "retryAt" DATETIME;

-- Preserve the previously scheduled backoff for each retryable device.
UPDATE "ScheduledPushDevice"
SET "retryAt" = (
    SELECT COALESCE("retryAt", "attemptedAt", "scheduledAt")
    FROM "ScheduledPushDelivery"
    WHERE "id" = "ScheduledPushDevice"."deliveryId"
)
WHERE "status" = 'RETRY' AND "deliveryId" IN (
    SELECT "id" FROM "ScheduledPushDelivery" WHERE "status" = 'RETRY'
);

UPDATE "ScheduledPushDelivery"
SET "retryAt" = COALESCE("attemptedAt", "scheduledAt")
WHERE "status" = 'RETRY' AND "retryAt" IS NULL;
