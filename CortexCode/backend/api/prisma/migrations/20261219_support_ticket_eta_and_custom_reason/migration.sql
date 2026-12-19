-- Non-destructive addition of Support Ticket ETA, custom reason, timezone, internal notes, and email delivery tracking
ALTER TABLE "SupportTicket"
  ADD COLUMN IF NOT EXISTS "customReason" TEXT,
  ADD COLUMN IF NOT EXISTS "timezone" TEXT,
  ADD COLUMN IF NOT EXISTS "expectedResolutionAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "internalNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "emailDeliveryStatus" TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS "lastEmailError" TEXT,
  ADD COLUMN IF NOT EXISTS "lastEmailSentAt" TIMESTAMP(3);
