-- Add dedicated submission lease fields to AssessmentSession without modifying existing records
ALTER TABLE "AssessmentSession"
ADD COLUMN IF NOT EXISTS "submissionLeaseToken" TEXT,
ADD COLUMN IF NOT EXISTS "submissionLeaseExpiresAt" TIMESTAMP(3);
