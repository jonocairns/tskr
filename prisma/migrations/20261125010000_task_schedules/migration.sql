CREATE TABLE "TaskSchedule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    CONSTRAINT "TaskSchedule_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "AssignedTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "TaskScheduleVersion" (
    "scheduleId" TEXT NOT NULL,
    "firstPosition" INTEGER NOT NULL,
    "anchorPosition" INTEGER NOT NULL,
    "interval" INTEGER NOT NULL,
    "timeZone" TEXT NOT NULL,
    "opensLocal" TEXT NOT NULL,
    "atLocal" TEXT,
    "dueLocal" TEXT,
    "expiresLocal" TEXT,
    PRIMARY KEY ("scheduleId", "firstPosition"),
    CONSTRAINT "TaskScheduleVersion_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "TaskSchedule" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "AssignedTask" ADD COLUMN "availableAt" DATETIME;
ALTER TABLE "AssignedTask" ADD COLUMN "intendedAt" DATETIME;
ALTER TABLE "AssignedTask" ADD COLUMN "dueAt" DATETIME;
ALTER TABLE "AssignedTask" ADD COLUMN "expiresAt" DATETIME;
ALTER TABLE "AssignedTask" ADD COLUMN "hasExplicitExpiry" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AssignedTask" ADD COLUMN "cadenceEndsAt" DATETIME;
ALTER TABLE "AssignedTask" ADD COLUMN "occurrenceScheduleId" TEXT REFERENCES "TaskSchedule" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AssignedTask" ADD COLUMN "schedulePosition" INTEGER;
ALTER TABLE "AssignedTask" ADD COLUMN "occurrenceOverridden" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AssignedTask" ADD COLUMN "skippedAt" DATETIME;

CREATE UNIQUE INDEX "TaskSchedule_sourceId_key" ON "TaskSchedule"("sourceId");
CREATE UNIQUE INDEX "AssignedTask_occurrenceScheduleId_schedulePosition_key" ON "AssignedTask"("occurrenceScheduleId", "schedulePosition");
