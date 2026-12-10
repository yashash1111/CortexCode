import fs from 'fs/promises';
import path from 'path';
import prisma from '../../../config/prisma';
import { extractResumeTextFromPdf } from './pdfExtractor';
import { analyzeResumeWithAI } from './resumeAnalyzerService';
import { findLiveMatchingJobs } from './liveJobMatcher';

export const RESUME_UPLOAD_DIR = path.resolve(process.cwd(), 'tmp', 'resumes');

export async function saveTempResumeBuffer(analysisId: string, buffer: Buffer): Promise<string> {
  await fs.mkdir(RESUME_UPLOAD_DIR, { recursive: true });
  const filePath = path.join(RESUME_UPLOAD_DIR, `${analysisId}.pdf`);
  await fs.writeFile(filePath, buffer);
  return filePath;
}

export async function processResumeAnalysisPipeline(params: {
  analysisId: string;
  userId: string;
  buffer?: Buffer;
  storagePath?: string | null;
}) {
  const { analysisId, userId } = params;

  try {
    await prisma.resumeAnalysis.update({
      where: { id: analysisId },
      data: {
        status: 'extracting',
        progress: 15,
        stageDetail: 'Extracting text from PDF resume...',
      },
    });

    let pdfBuffer = params.buffer;
    if (!pdfBuffer && params.storagePath) {
      pdfBuffer = await fs.readFile(params.storagePath);
    }
    if (!pdfBuffer) {
      throw new Error('Resume PDF buffer is unavailable for processing.');
    }

    const extraction = await extractResumeTextFromPdf(pdfBuffer);

    await prisma.resumeAnalysis.update({
      where: { id: analysisId },
      data: {
        status: extraction.isScannedPdf ? 'ocr_fallback' : 'analyzing',
        progress: extraction.isScannedPdf ? 40 : 50,
        stageDetail: extraction.isScannedPdf
          ? 'Scanned PDF detected — completed OCR extraction. Running AI analysis...'
          : 'Running comprehensive AI resume evaluation...',
        extractionMethod: extraction.extractionMethod,
        isScannedPdf: extraction.isScannedPdf,
        pageCount: extraction.pageCount,
        extractedText: extraction.text,
      },
    });

    const analysis = await analyzeResumeWithAI({
      extractedText: extraction.text,
      userId,
    });

    await prisma.resumeAnalysis.update({
      where: { id: analysisId },
      data: {
        status: 'matching_jobs',
        progress: 78,
        stageDetail: 'Fetching & matching live job opportunities from verified sources...',
        overallScore: analysis.overallScore,
        atsScore: analysis.atsScore,
        sectionScores: analysis.sectionScores as object,
        parsedProfile: analysis.parsedProfile as object,
        analysisResult: analysis as object,
      },
    });

    const { jobs } = await findLiveMatchingJobs(analysis.parsedProfile, 12);

    await prisma.resumeJobMatch.deleteMany({
      where: { resumeAnalysisId: analysisId },
    });

    if (jobs.length > 0) {
      await prisma.resumeJobMatch.createMany({
        data: jobs.map((job) => ({
          resumeAnalysisId: analysisId,
          userId,
          title: job.title,
          company: job.company,
          companyWebsite: job.companyWebsite,
          location: job.location,
          employmentType: job.employmentType,
          remote: job.remote,
          salaryRange: job.salaryRange,
          matchPercentage: job.matchPercentage,
          matchedSkills: job.matchedSkills,
          missingSkills: job.missingSkills,
          matchReasoning: job.matchReasoning,
          descriptionSnippet: job.descriptionSnippet,
          applyUrl: job.applyUrl,
          sourceUrl: job.sourceUrl,
          sourceName: job.sourceName,
          postedAt: job.postedAt,
          verifiedAt: new Date(job.verifiedAt),
        })),
      });
    }

    await prisma.resumeAnalysis.update({
      where: { id: analysisId },
      data: {
        status: 'completed',
        progress: 100,
        stageDetail: 'Resume analysis and live job matching complete.',
        completedAt: new Date(),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Resume processing failed.';
    await prisma.resumeAnalysis
      .update({
        where: { id: analysisId },
        data: {
          status: 'failed',
          stageDetail: 'Processing failed',
          error: message,
        },
      })
      .catch(() => {});
  } finally {
    if (params.storagePath) {
      await fs.unlink(params.storagePath).catch(() => {});
    }
  }
}
