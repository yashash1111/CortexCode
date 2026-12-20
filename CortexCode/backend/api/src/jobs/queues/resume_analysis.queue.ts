import { Queue } from 'bullmq';
import { connection, getQueuePrefix } from '../../config/redis';
import { processResumeAnalysisPipeline } from '../../modules/resume-analyzer/services/resumePipeline';

export const resumeAnalysisQueue = new Queue('resume-analysis', { connection, prefix: getQueuePrefix() });

resumeAnalysisQueue.on('error', (err) => {
  console.error('[ResumeAnalysisQueue] Redis error:', err.message);
});

export async function enqueueResumeAnalysisJob(params: {
  analysisId: string;
  userId: string;
  storagePath: string;
  buffer: Buffer;
}) {
  const { analysisId, userId, storagePath, buffer } = params;

  try {
    await Promise.race([
      resumeAnalysisQueue.add(
        'analyze-resume',
        {
          analysisId,
          userId,
          storagePath,
        },
        {
          jobId: `resume_${analysisId}`,
          attempts: 2,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 50,
          removeOnFail: 50,
        }
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Redis queue enqueue timeout')), 2500)
      ),
    ]);
    return { mode: 'queued' as const };
  } catch {
    // Graceful async in-process fallback when Redis/BullMQ is unavailable
    void processResumeAnalysisPipeline({
      analysisId,
      userId,
      buffer,
      storagePath,
    });
    return { mode: 'inline_async' as const };
  }
}
