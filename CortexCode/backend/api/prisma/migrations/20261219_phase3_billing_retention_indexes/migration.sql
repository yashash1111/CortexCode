-- Phase 3: Billing Idempotency, Retention (SetNull), Original Filename, and Performance Indexes
-- Safe, idempotent forward migration preserving all existing records.

-- 1. SupportTicketAttachment originalFileName
ALTER TABLE "SupportTicketAttachment" ADD COLUMN IF NOT EXISTS "originalFileName" TEXT;

-- 2. Subscription.lastPaymentId uniqueness for payment-to-activation idempotency
CREATE UNIQUE INDEX IF NOT EXISTS "Subscription_lastPaymentId_key" ON "Subscription"("lastPaymentId");

-- 3. Retention: make user/sender/uploader/changedBy nullable and switch FK ON DELETE CASCADE -> ON DELETE SET NULL
ALTER TABLE "Payment" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Payment" DROP CONSTRAINT IF EXISTS "Payment_userId_fkey";
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Subscription" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Subscription" DROP CONSTRAINT IF EXISTS "Subscription_userId_fkey";
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SecurityEvent" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "SecurityEvent" DROP CONSTRAINT IF EXISTS "SecurityEvent_userId_fkey";
ALTER TABLE "SecurityEvent" ADD CONSTRAINT "SecurityEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SupportTicket" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "SupportTicket" DROP CONSTRAINT IF EXISTS "SupportTicket_userId_fkey";
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SupportTicketMessage" ALTER COLUMN "senderId" DROP NOT NULL;
ALTER TABLE "SupportTicketMessage" DROP CONSTRAINT IF EXISTS "SupportTicketMessage_senderId_fkey";
ALTER TABLE "SupportTicketMessage" ADD CONSTRAINT "SupportTicketMessage_senderId_fkey"
  FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SupportTicketAttachment" ALTER COLUMN "uploaderId" DROP NOT NULL;
ALTER TABLE "SupportTicketAttachment" DROP CONSTRAINT IF EXISTS "SupportTicketAttachment_uploaderId_fkey";
ALTER TABLE "SupportTicketAttachment" ADD CONSTRAINT "SupportTicketAttachment_uploaderId_fkey"
  FOREIGN KEY ("uploaderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SupportTicketStatusHistory" ALTER COLUMN "changedById" DROP NOT NULL;
ALTER TABLE "SupportTicketStatusHistory" DROP CONSTRAINT IF EXISTS "SupportTicketStatusHistory_changedById_fkey";
ALTER TABLE "SupportTicketStatusHistory" ADD CONSTRAINT "SupportTicketStatusHistory_changedById_fkey"
  FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Performance Indexes
CREATE INDEX IF NOT EXISTS "RefreshToken_tokenHash_idx" ON "RefreshToken"("tokenHash");
CREATE INDEX IF NOT EXISTS "RefreshToken_userId_revokedAt_expiresAt_idx" ON "RefreshToken"("userId", "revokedAt", "expiresAt");

CREATE INDEX IF NOT EXISTS "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_userId_category_read_createdAt_idx" ON "Notification"("userId", "category", "read", "createdAt");

CREATE INDEX IF NOT EXISTS "SecurityEvent_timestamp_idx" ON "SecurityEvent"("timestamp");

CREATE INDEX IF NOT EXISTS "AssessmentSession_submittedAt_idx" ON "AssessmentSession"("submittedAt");
CREATE INDEX IF NOT EXISTS "AssessmentSession_startedAt_idx" ON "AssessmentSession"("startedAt");
CREATE INDEX IF NOT EXISTS "AssessmentSession_userId_status_idx" ON "AssessmentSession"("userId", "status");

CREATE INDEX IF NOT EXISTS "AssessmentResult_userId_idx" ON "AssessmentResult"("userId");
CREATE INDEX IF NOT EXISTS "AssessmentResult_assessmentId_idx" ON "AssessmentResult"("assessmentId");
CREATE INDEX IF NOT EXISTS "AssessmentResult_userId_submittedAt_idx" ON "AssessmentResult"("userId", "submittedAt");

CREATE INDEX IF NOT EXISTS "IngestionJob_status_createdAt_idx" ON "IngestionJob"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "IngestionJob_createdAt_idx" ON "IngestionJob"("createdAt");
CREATE INDEX IF NOT EXISTS "IngestionJob_userId_createdAt_idx" ON "IngestionJob"("userId", "createdAt");

CREATE INDEX IF NOT EXISTS "Payment_status_capturedAt_idx" ON "Payment"("status", "capturedAt");
CREATE INDEX IF NOT EXISTS "Payment_createdAt_idx" ON "Payment"("createdAt");
CREATE INDEX IF NOT EXISTS "Payment_planId_idx" ON "Payment"("planId");

CREATE INDEX IF NOT EXISTS "Subscription_createdAt_idx" ON "Subscription"("createdAt");
CREATE INDEX IF NOT EXISTS "Subscription_status_idx" ON "Subscription"("status");
CREATE INDEX IF NOT EXISTS "Subscription_planId_idx" ON "Subscription"("planId");

CREATE INDEX IF NOT EXISTS "SupportTicket_userId_status_lastMessageAt_idx" ON "SupportTicket"("userId", "status", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "SupportTicket_category_lastMessageAt_idx" ON "SupportTicket"("category", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "SupportTicket_createdAt_idx" ON "SupportTicket"("createdAt");

CREATE INDEX IF NOT EXISTS "SupportTicketAttachment_uploaderId_idx" ON "SupportTicketAttachment"("uploaderId");
CREATE INDEX IF NOT EXISTS "SupportTicketAttachment_sha256_idx" ON "SupportTicketAttachment"("sha256");

CREATE INDEX IF NOT EXISTS "AuthChallenge_email_purpose_consumedAt_invalidatedAt_createdAt_idx"
  ON "AuthChallenge"("email", "purpose", "consumedAt", "invalidatedAt", "createdAt");
CREATE INDEX IF NOT EXISTS "AuthChallenge_userId_idx" ON "AuthChallenge"("userId");
