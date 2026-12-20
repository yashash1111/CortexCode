ALTER TABLE "UserMemory"
  ADD COLUMN IF NOT EXISTS "projectKey" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceConversationId" TEXT,
  ADD COLUMN IF NOT EXISTS "confidence" TEXT NOT NULL DEFAULT 'confirmed',
  ADD COLUMN IF NOT EXISTS "verified" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "UserMemory_userId_projectKey_idx"
  ON "UserMemory"("userId", "projectKey");
