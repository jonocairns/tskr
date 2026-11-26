ALTER TABLE "AssignedTask" ADD COLUMN "repeatAfterCompletion" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AssignedTask" ADD COLUMN "completionRepeatFromId" TEXT REFERENCES "AssignedTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "AssignedTask_completionRepeatFromId_key" ON "AssignedTask"("completionRepeatFromId");
