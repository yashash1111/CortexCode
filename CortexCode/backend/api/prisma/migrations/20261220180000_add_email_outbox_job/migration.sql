CREATE TABLE IF NOT EXISTS "EmailOutboxJob" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "notificationId" TEXT,
    "userId" TEXT,
    "supportTicketId" TEXT,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "replyTo" TEXT,
    "tags" JSONB,
    "attachments" JSONB,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "provider" TEXT,
    "providerMessageId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailOutboxJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EmailOutboxJob_eventId_key" ON "EmailOutboxJob"("eventId");
CREATE INDEX IF NOT EXISTS "EmailOutboxJob_status_nextAttemptAt_idx" ON "EmailOutboxJob"("status", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "EmailOutboxJob_supportTicketId_idx" ON "EmailOutboxJob"("supportTicketId");
CREATE INDEX IF NOT EXISTS "EmailOutboxJob_userId_idx" ON "EmailOutboxJob"("userId");
CREATE INDEX IF NOT EXISTS "EmailOutboxJob_providerMessageId_idx" ON "EmailOutboxJob"("providerMessageId");
