CREATE TABLE IF NOT EXISTS "SupportFeedback" (
  "id" TEXT NOT NULL,
  "userId" TEXT,
  "ticketId" TEXT,
  "category" TEXT NOT NULL DEFAULT 'general',
  "rating" INTEGER,
  "content" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'new',
  "adminNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportFeedback_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportFeedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "SupportFeedback_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SupportFeedback_userId_createdAt_idx" ON "SupportFeedback"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "SupportFeedback_ticketId_idx" ON "SupportFeedback"("ticketId");
CREATE INDEX IF NOT EXISTS "SupportFeedback_status_createdAt_idx" ON "SupportFeedback"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "SupportFeedback_category_createdAt_idx" ON "SupportFeedback"("category", "createdAt");
