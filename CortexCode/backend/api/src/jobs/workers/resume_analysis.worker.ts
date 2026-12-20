import { Worker, Job } from 'bullmq';
import { connection, getQueuePrefix } from '../../config/redis';
import { processResumeAnalysisPipeline } from '../../modules/resume-analyzer/services/resumePipeline';

interface ResumeAnalysisJobData {
  analysisId: string;
  userId: string;
  storagePath: string;
}

export const resumeAnalysisWorker = new Worker<ResumeAnalysisJobData>(
  'resume-analysis',
  async (job: Job<ResumeAnalysisJobData>) => {
    const { analysisId, userId, storagePath } = job.data;
    await processResumeAnalysisPipeline({
      analysisId,
      userId,
      storagePath,
    });
  },
  {
    connection,
    prefix: getQueuePrefix(),
    concurrency: 2,
  }
);

resumeAnalysisWorker.on('failed', (job, err) => {
  console.error(`[ResumeAnalysisWorker] Job ${job?.id} failed:`, err.message);
});

resumeAnalysisWorker.on('error', (err) => {
  console.error('[ResumeAnalysisWorker] Worker error:', err.message);
});
