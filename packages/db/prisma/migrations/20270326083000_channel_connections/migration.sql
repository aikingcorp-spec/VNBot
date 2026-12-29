ALTER TABLE "messaging_installations"
  ADD COLUMN "channelWay" TEXT,
  ADD COLUMN "channelState" TEXT,
  ADD COLUMN "channelError" TEXT,
  ADD COLUMN "channelSession" TEXT;

ALTER TABLE "external_conversations"
  ADD COLUMN "channelPaused" BOOLEAN,
  ADD COLUMN "channelInboundAt" TIMESTAMP(3);

ALTER TABLE "messaging_install_sessions"
  ADD COLUMN "channelCiphertext" TEXT,
  ADD COLUMN "installationId" TEXT REFERENCES "messaging_installations"("id") ON DELETE CASCADE;
CREATE INDEX "messaging_install_sessions_installationId_idx" ON "messaging_install_sessions"("installationId");
