ALTER TABLE "TaskScheduleVersion" ADD COLUMN "rotation" JSONB;
ALTER TABLE "AssignedTask" ADD COLUMN "occurrenceAssigneeOverride" JSONB;

CREATE TABLE "TaskOccurrenceAssigneeSnapshot" (
    "logId" TEXT NOT NULL PRIMARY KEY,
    "assignedToId" TEXT,
    CONSTRAINT "TaskOccurrenceAssigneeSnapshot_logId_fkey" FOREIGN KEY ("logId") REFERENCES "PointLog" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskOccurrenceAssigneeSnapshot_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "TaskOccurrenceAssigneeSnapshot_assignedToId_idx" ON "TaskOccurrenceAssigneeSnapshot"("assignedToId");
