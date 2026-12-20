ALTER TABLE "Message"
  ADD COLUMN IF NOT EXISTS "feedbackContentType" TEXT,
  ADD COLUMN IF NOT EXISTS "feedbackUpdatedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Message_feedback_feedbackUpdatedAt_idx"
  ON "Message"("feedback", "feedbackUpdatedAt");
