-- A live successor and its predecessor's cutoff record the due instant that was used.
-- Rejection clears the cutoff, but a waiting successor retains the window from a sole rejected log.
-- Once a successor has work, an older log may have set its window even if another log now qualifies.
WITH attributable AS (
  SELECT MIN(log.id) AS logId, successor.dueAt AS dueAt
  FROM "AssignedTask" AS predecessor
  JOIN "AssignedTask" AS successor ON successor.completionRepeatFromId = predecessor.id
    AND successor.householdId = predecessor.householdId AND successor.presetId = predecessor.presetId
  JOIN "PointLog" AS log ON log.assignedTaskId = predecessor.id AND log.householdId = predecessor.householdId
  WHERE predecessor.repeatAfterCompletion = true
    AND predecessor.archivedAt IS NULL AND successor.archivedAt IS NULL
    AND successor.availableAt = successor.dueAt
    AND log.revertedAt IS NULL
    AND (
      (
        successor.status IN ('ACTIVE', 'COMPLETED')
        AND successor.dueAt = predecessor.cadenceEndsAt
        AND log.status IN ('PENDING', 'APPROVED')
        AND (
          NOT EXISTS (SELECT 1 FROM "PointLog" WHERE assignedTaskId = successor.id)
          OR NOT EXISTS (SELECT 1 FROM "PointLog" WHERE assignedTaskId = predecessor.id AND id != log.id)
        )
      )
      OR (
        successor.status = 'WAITING_FOR_COMPLETION'
        AND predecessor.cadenceEndsAt IS NULL
        AND log.status = 'REJECTED'
        AND NOT EXISTS (SELECT 1 FROM "PointLog" WHERE assignedTaskId = successor.id)
        AND NOT EXISTS (SELECT 1 FROM "PointLog" WHERE assignedTaskId = predecessor.id AND id != log.id)
      )
    )
  GROUP BY predecessor.id, successor.dueAt
  HAVING COUNT(*) = 1
)
UPDATE "PointLog"
SET completionRepeatDueAt = (SELECT dueAt FROM attributable WHERE logId = "PointLog".id)
WHERE id IN (SELECT logId FROM attributable) AND completionRepeatDueAt IS NULL;
