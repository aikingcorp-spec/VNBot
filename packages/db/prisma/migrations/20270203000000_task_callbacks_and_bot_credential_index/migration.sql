CREATE TABLE "task_callbacks" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "issuerKeyId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "deliveredRunId" TEXT,
    "deliveredStatus" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_callbacks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "task_callbacks_taskId_key" ON "task_callbacks"("taskId");
CREATE INDEX "task_callbacks_spaceId_userId_idx" ON "task_callbacks"("spaceId", "userId");
ALTER TABLE "task_callbacks" ADD CONSTRAINT "task_callbacks_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- A callback belongs to the member who started the task.
ALTER TABLE "task_callbacks" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "task_callbacks_tenant" ON "task_callbacks"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "task_callbacks_system" ON "task_callbacks" USING ((SELECT app_rls_bypass()));

CREATE INDEX "bots_modelCredentialId_idx" ON "bots"("modelCredentialId");
