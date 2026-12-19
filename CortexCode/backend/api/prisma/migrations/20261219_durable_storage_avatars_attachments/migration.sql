-- Durable PostgreSQL storage for user avatars and support attachments
ALTER TABLE "SupportTicketAttachment" ADD COLUMN IF NOT EXISTS "fileData" BYTEA;

CREATE TABLE IF NOT EXISTS "UserAvatar" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserAvatar_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserAvatar_userId_key" ON "UserAvatar"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "UserAvatar_fileName_key" ON "UserAvatar"("fileName");

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'UserAvatar_userId_fkey'
  ) THEN
    ALTER TABLE "UserAvatar"
      ADD CONSTRAINT "UserAvatar_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
