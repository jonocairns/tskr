BEGIN;

ALTER TABLE "PointLog" ADD COLUMN "completionRepeatUpgradeContext" JSONB;

-- Account deletion can cascade the log that set a successor's window. Even a live
-- successor with one surviving qualifying log cannot establish that log's due time.
-- Snapshot the settings that survive the upgrade for later reconciliation of each log.
UPDATE "PointLog" AS log
SET "completionRepeatUpgradeContext" = json_object(
  'timeZone', household.timeZone,
  'interval', predecessor.cadenceIntervalMinutes
)
FROM "AssignedTask" AS predecessor
JOIN "AssignedTask" AS successor ON successor.completionRepeatFromId = predecessor.id
  AND successor.householdId = predecessor.householdId AND successor.presetId = predecessor.presetId
JOIN "Household" AS household ON household.id = predecessor.householdId
WHERE log.assignedTaskId = predecessor.id AND log.householdId = predecessor.householdId
  AND predecessor.repeatAfterCompletion = true
  AND predecessor.archivedAt IS NULL AND successor.archivedAt IS NULL
  AND log.kind = 'PRESET'
  AND log.revertedAt IS NULL
  AND log.completionRepeatDueAt IS NULL;

COMMIT;
