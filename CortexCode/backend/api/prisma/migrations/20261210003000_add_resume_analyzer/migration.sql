-- CreateTable
CREATE TABLE "ResumeAnalysis" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileMimeType" TEXT NOT NULL DEFAULT 'application/pdf',
    "fileHash" TEXT NOT NULL,
    "storagePath" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "stageDetail" TEXT,
    "extractionMethod" TEXT,
    "isScannedPdf" BOOLEAN NOT NULL DEFAULT false,
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "extractedText" TEXT,
    "overallScore" DOUBLE PRECISION,
    "atsScore" DOUBLE PRECISION,
    "sectionScores" JSONB,
    "parsedProfile" JSONB,
    "analysisResult" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ResumeAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResumeJobMatch" (
    "id" TEXT NOT NULL,
    "resumeAnalysisId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "companyWebsite" TEXT,
    "location" TEXT,
    "employmentType" TEXT,
    "remote" BOOLEAN NOT NULL DEFAULT false,
    "salaryRange" TEXT,
    "matchPercentage" DOUBLE PRECISION NOT NULL,
    "matchedSkills" JSONB NOT NULL,
    "missingSkills" JSONB NOT NULL,
    "matchReasoning" TEXT NOT NULL,
    "descriptionSnippet" TEXT NOT NULL,
    "applyUrl" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "sourceName" TEXT NOT NULL,
    "postedAt" TEXT,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResumeJobMatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResumeAnalysis_userId_createdAt_idx" ON "ResumeAnalysis"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ResumeAnalysis_status_idx" ON "ResumeAnalysis"("status");

-- CreateIndex
CREATE INDEX "ResumeAnalysis_fileHash_idx" ON "ResumeAnalysis"("fileHash");

-- CreateIndex
CREATE INDEX "ResumeJobMatch_resumeAnalysisId_matchPercentage_idx" ON "ResumeJobMatch"("resumeAnalysisId", "matchPercentage");

-- CreateIndex
CREATE INDEX "ResumeJobMatch_userId_idx" ON "ResumeJobMatch"("userId");

-- AddForeignKey
ALTER TABLE "ResumeAnalysis" ADD CONSTRAINT "ResumeAnalysis_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResumeJobMatch" ADD CONSTRAINT "ResumeJobMatch_resumeAnalysisId_fkey" FOREIGN KEY ("resumeAnalysisId") REFERENCES "ResumeAnalysis"("id") ON DELETE CASCADE ON UPDATE CASCADE;
