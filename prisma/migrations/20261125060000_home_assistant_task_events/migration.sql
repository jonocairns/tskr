CREATE TABLE "HomeAssistantIntegration" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "householdId" TEXT NOT NULL,
    "presetId" TEXT NOT NULL,
    "createdByMemberId" TEXT NOT NULL,
    "assigneeMemberId" TEXT,
    "credentialDigest" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" DATETIME,
    CONSTRAINT "HomeAssistantIntegration_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HomeAssistantIntegration_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "PresetTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "HomeAssistantIntegration_credentialDigest_key" ON "HomeAssistantIntegration"("credentialDigest");
CREATE INDEX "HomeAssistantIntegration_householdId_revokedAt_idx" ON "HomeAssistantIntegration"("householdId", "revokedAt");
CREATE INDEX "HomeAssistantIntegration_presetId_idx" ON "HomeAssistantIntegration"("presetId");

CREATE TABLE "HomeAssistantTaskEvent" (
    "integrationId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "assignedTaskId" TEXT NOT NULL,
    PRIMARY KEY ("integrationId", "eventId"),
    CONSTRAINT "HomeAssistantTaskEvent_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "HomeAssistantIntegration" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HomeAssistantTaskEvent_assignedTaskId_fkey" FOREIGN KEY ("assignedTaskId") REFERENCES "AssignedTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "HomeAssistantTaskEvent_assignedTaskId_key" ON "HomeAssistantTaskEvent"("assignedTaskId");
