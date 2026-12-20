import fs from 'fs/promises';
import path from 'path';
import prisma from '../../../config/prisma';
import { NotificationService } from '../../notifications/services/notification.service';
import { buildTaskNotificationEmail } from '../../notifications/services/emailTemplates';
import { emitRealtimeEvent } from '../../realtime/socket.service';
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

    let jobs: Awaited<ReturnType<typeof findLiveMatchingJobs>>['jobs'] = [];
    let jobMatchNote: string | null = null;
    try {
      const matchRes = await Promise.race([
        findLiveMatchingJobs(analysis.parsedProfile, 12),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Live job matching timed out')), 15000)
        ),
      ]);
      jobs = matchRes.jobs;
    } catch (jobErr: unknown) {
      jobMatchNote =
        jobErr instanceof Error ? jobErr.message : 'Live job providers were temporarily unavailable.';
      console.warn(`[ResumePipeline] Non-fatal job match failure for ${analysisId}: ${jobMatchNote}`);
    }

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
        stageDetail: jobMatchNote
          ? 'Resume analysis complete. Live job matching timed out — click Refresh Jobs to retry.'
          : 'Resume analysis and live job matching complete.',
        completedAt: new Date(),
      },
    });

    emitRealtimeEvent({
      eventId: `resume_completed_${analysisId}`,
      type: 'activity',
      action: 'resume_analysis_completed',
      entityType: 'resume_analysis',
      entityId: analysisId,
      userId,
      title: 'Resume Analysis Completed',
      summary: `ATS ${analysis.atsScore ?? 'N/A'}% · Overall ${analysis.overallScore ?? 'N/A'}% · ${jobs.length} matched jobs`,
      data: {
        analysisId,
        atsScore: analysis.atsScore ?? null,
        overallScore: analysis.overallScore ?? null,
        matchedJobs: jobs.length,
      },
    });

    const userRow = await prisma.user.findUnique({ where: { id: params.userId }, select: { name: true } });
    await NotificationService.notify({
      userId: params.userId,
      eventId: `resume_done_${analysisId}`,
      type: 'ai',
      category: 'resume',
      critical: true,
      channels: { inApp: true, email: true, push: true },
      title: 'Resume Analysis Complete',
      content: `Your resume analysis scored ${analysis.overallScore ?? 'N/A'}% overall and ${analysis.atsScore ?? 'N/A'}% ATS.`,
      link: `/resume-analyzer?id=${analysisId}`,
      email: buildTaskNotificationEmail({
        name: userRow?.name || 'Developer',
        subject: 'CortexCode: Resume Analysis Complete',
        title: 'Resume Analysis Ready',
        message: 'Your resume analysis and live job matching are now complete.',
        details: [
          { label: 'Overall Score', value: `${analysis.overallScore ?? 'N/A'}%` },
          { label: 'ATS Score', value: `${analysis.atsScore ?? 'N/A'}%` },
        ],
        ctaLabel: 'View Resume Report',
        ctaUrl: `${(process.env.FRONTEND_URL || process.env.CLIENT_URL || 'https://cortexcode-frontend.vercel.app').replace(/\/+$/, '')}/resume-analyzer?id=${analysisId}`,
      }),
    }).catch((notifyErr) => {
      console.error('[ResumePipeline] Failed to enqueue completion notification:', notifyErr?.message || notifyErr);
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

    void NotificationService.notify({
      userId: params.userId,
      eventId: `resume_failed_${analysisId}`,
      type: 'system',
      category: 'resume',
      title: 'Resume Analysis Failed',
      content: `Resume processing failed: ${message}`,
      link: '/resume-analyzer',
    }).catch(() => {});
  } finally {
    if (params.storagePath) {
      await fs.unlink(params.storagePath).catch(() => {});
    }
  }
}
