CREATE TABLE "McpTaskCredential" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "membershipId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "scope" TEXT NOT NULL CHECK ("scope" IN ('READ', 'ADD_SELF', 'ASSIGN')),
    "revokedAt" DATETIME,
    CONSTRAINT "McpTaskCredential_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "HouseholdMember" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "McpTaskCredential_tokenHash_key" ON "McpTaskCredential"("tokenHash");
CREATE INDEX "McpTaskCredential_membershipId_idx" ON "McpTaskCredential"("membershipId");
