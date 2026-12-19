-- Durable single-use challenges for Admin 2FA Login OTP and Password Recovery
CREATE TABLE IF NOT EXISTS "AuthChallenge" (
  "id" TEXT NOT NULL,
  "userId" TEXT,
  "email" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "challengeTokenHash" TEXT NOT NULL,
  "otpHash" TEXT NOT NULL,
  "resetTokenHash" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "verifiedAt" TIMESTAMP(3),
  "consumedAt" TIMESTAMP(3),
  "invalidatedAt" TIMESTAMP(3),
  "ipAddress" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuthChallenge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AuthChallenge_challengeTokenHash_key" ON "AuthChallenge"("challengeTokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "AuthChallenge_resetTokenHash_key" ON "AuthChallenge"("resetTokenHash");
CREATE INDEX IF NOT EXISTS "AuthChallenge_email_purpose_expiresAt_idx" ON "AuthChallenge"("email", "purpose", "expiresAt");
