import { Request, Response } from 'express';
import { z } from 'zod';
import prisma from '../../../config/prisma';
import { validatePdfUpload } from '../services/pdfExtractor';
import { saveTempResumeBuffer } from '../services/resumePipeline';
import { enqueueResumeAnalysisJob } from '../../../jobs/queues/resume_analysis.queue';
import { findLiveMatchingJobs } from '../services/liveJobMatcher';
import { EntitlementService } from '../../billing/entitlement.service';
import { emitRealtimeEvent } from '../../realtime/socket.service';
import type { ResumeParsedProfile } from '../types/resume.types';

const idParamSchema = z.object({
  id: z.string().uuid('Invalid resume analysis ID.'),
});

export class ResumeController {
  static async uploadResume(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      const file = req.file;
      if (!file) {
        return res.status(400).json({ success: false, error: { message: 'Please upload a PDF resume file.' } });
      }

      const quota = await EntitlementService.checkFeatureQuota(userId, 'resume_analysis');
      if (!quota.allowed) {
        return res.status(403).json({
          success: false,
          error: {
            message: `Monthly resume analysis limit reached (${quota.used}/${quota.limit}). Upgrade to CortexCode Pro for 50 analyses/month.`,
            code: 'PRO_UPGRADE_REQUIRED',
            upgradeRequired: true,
          },
        });
      }

      const validation = validatePdfUpload(file.originalname, file.mimetype, file.buffer);
      if (!validation.valid) {
        return res.status(400).json({ success: false, error: { message: validation.reason } });
      }

      // Duplicate-job prevention: reuse an active in-flight analysis for the same PDF hash within 5 minutes
      const existingActive = await prisma.resumeAnalysis.findFirst({
        where: {
          userId,
          fileHash: validation.fileHash,
          status: { in: ['queued', 'extracting', 'ocr_fallback', 'analyzing', 'matching_jobs'] },
          createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (existingActive) {
        return res.status(202).json({
          success: true,
          data: {
            analysis: existingActive,
            processingMode: 'deduplicated',
          },
        });
      }

      const analysis = await prisma.resumeAnalysis.create({
        data: {
          userId,
          fileName: file.originalname,
          fileSize: file.size,
          fileMimeType: 'application/pdf',
          fileHash: validation.fileHash,
          status: 'queued',
          progress: 5,
          stageDetail: 'Queued for PDF extraction and AI resume analysis...',
        },
      });

      const storagePath = await saveTempResumeBuffer(analysis.id, file.buffer);
      await prisma.resumeAnalysis.update({
        where: { id: analysis.id },
        data: { storagePath },
      });

      const enqueueResult = await enqueueResumeAnalysisJob({
        analysisId: analysis.id,
        userId,
        storagePath,
        buffer: file.buffer,
      });

      emitRealtimeEvent({
        eventId: `resume_uploaded_${analysis.id}`,
        type: 'file_upload',
        action: 'resume_analysis_started',
        entityType: 'resume_analysis',
        entityId: analysis.id,
        userId,
        title: 'Resume Analysis Started',
        summary: `${file.originalname} (${Math.round(file.size / 1024)} KB)`,
        data: { analysisId: analysis.id, fileName: file.originalname, processingMode: enqueueResult.mode },
      });

      return res.status(202).json({
        success: true,
        data: {
          analysis,
          processingMode: enqueueResult.mode,
        },
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to upload resume.';
      return res.status(500).json({ success: false, error: { message } });
    }
  }

  static async listAnalyses(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      const analyses = await prisma.resumeAnalysis.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: {
          _count: { select: { jobMatches: true } },
        },
      });

      return res.json({ success: true, data: analyses });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to list resume analyses.';
      return res.status(500).json({ success: false, error: { message } });
    }
  }

  static async getAnalysis(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      const parsed = idParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }

      const analysis = await prisma.resumeAnalysis.findFirst({
        where: { id: parsed.data.id, userId },
        include: {
          jobMatches: {
            orderBy: { matchPercentage: 'desc' },
          },
        },
      });

      if (!analysis) {
        return res.status(404).json({ success: false, error: { message: 'Resume analysis not found.' } });
      }

      return res.json({ success: true, data: analysis });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to fetch resume analysis.';
      return res.status(500).json({ success: false, error: { message } });
    }
  }

  static async refreshJobs(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      const parsed = idParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }

      const analysis = await prisma.resumeAnalysis.findFirst({
        where: { id: parsed.data.id, userId },
      });

      if (!analysis || !analysis.parsedProfile) {
        return res.status(404).json({
          success: false,
          error: { message: 'Completed resume analysis not found.' },
        });
      }

      const profile = analysis.parsedProfile as unknown as ResumeParsedProfile;
      const { jobs, sourcesQueried } = await findLiveMatchingJobs(profile, 12);

      await prisma.resumeJobMatch.deleteMany({
        where: { resumeAnalysisId: analysis.id },
      });

      if (jobs.length > 0) {
        await prisma.resumeJobMatch.createMany({
          data: jobs.map((job) => ({
            resumeAnalysisId: analysis.id,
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

      const updatedMatches = await prisma.resumeJobMatch.findMany({
        where: { resumeAnalysisId: analysis.id },
        orderBy: { matchPercentage: 'desc' },
      });

      return res.json({
        success: true,
        data: {
          jobMatches: updatedMatches,
          sourcesQueried,
        },
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to refresh live job matches.';
      return res.status(500).json({ success: false, error: { message } });
    }
  }

  static async deleteAnalysis(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      const parsed = idParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }

      const existing = await prisma.resumeAnalysis.findFirst({
        where: { id: parsed.data.id, userId },
      });
      if (!existing) {
        return res.status(404).json({ success: false, error: { message: 'Resume analysis not found.' } });
      }

      await prisma.resumeAnalysis.delete({ where: { id: existing.id } });
      return res.json({ success: true });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to delete resume analysis.';
      return res.status(500).json({ success: false, error: { message } });
    }
  }
}
