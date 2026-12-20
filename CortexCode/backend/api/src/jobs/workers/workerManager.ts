import type { Queue, Worker } from 'bullmq';
import { checkRedisHealth, connection } from '../../config/redis';
import { validateBackendEnvAtStartup } from '../../config/env';
import prisma from '../../config/prisma';

interface QueueMetricSnapshot {
  name: string;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
}

let workersInitialized = false;
let initializingPromise: Promise<boolean> | null = null;
let redisQuotaTripped = false;
const activeWorkers: Worker[] = [];
const registeredQueues: Queue[] = [];
let lastJobCompletedAt: string | null = null;
let stalledJobsCount = 0;

export async function initBackgroundWorkers(): Promise<boolean> {
  if (workersInitialized) return true;
  if (initializingPromise) return initializingPromise;

  initializingPromise = (async () => {
    validateBackendEnvAtStartup();
    const ready = await checkRedisHealth();
    if (!ready) {
      return false;
    }

    const [
      { indexingWorker },
      { prReviewWorker },
      { docIngestionWorker },
      { resumeAnalysisWorker },
      { indexingQueue },
      { prReviewQueue },
      { docIngestionQueue },
      { resumeAnalysisQueue },
    ] = await Promise.all([
      import('./indexing.worker'),
      import('./pr_review.worker'),
      import('./doc_ingestion.worker'),
      import('./resume_analysis.worker'),
      import('../queues/indexing.queue'),
      import('../queues/pr_review.queue'),
      import('../queues/doc_ingestion.queue'),
      import('../queues/resume_analysis.queue'),
    ]);

    const workers: Worker[] = [
      indexingWorker,
      prReviewWorker,
      docIngestionWorker,
      resumeAnalysisWorker,
    ];
    for (const w of workers) {
      if (!activeWorkers.includes(w)) {
        w.on('completed', () => {
          lastJobCompletedAt = new Date().toISOString();
        });
        w.on('stalled', (jobId) => {
          stalledJobsCount += 1;
          console.warn(`[Workers:${w.name}] Job stalled: ${jobId}`);
        });
        w.on('failed', (job, err) => {
          console.error(`[Workers:${w.name}] Job failed (${job?.id}): ${err?.message}`);
        });
        w.on('error', (err) => {
          const msg = String(err?.message || '');
          if (msg.includes('max requests limit exceeded') || msg.includes('ERR max requests')) {
            if (!redisQuotaTripped) {
              redisQuotaTripped = true;
              console.error(
                '[Workers] Redis monthly request quota exceeded — shutting down BullMQ workers to prevent log/CPU storm until REDIS_URL is upgraded or replaced.'
              );
              void shutdownBackgroundWorkers().catch(() => {});
            }
          }
        });
        activeWorkers.push(w);
      }
    }

    const queues: Queue[] = [
      indexingQueue,
      prReviewQueue,
      docIngestionQueue,
      resumeAnalysisQueue,
    ];
    for (const q of queues) {
      if (!registeredQueues.includes(q)) {
        registeredQueues.push(q);
      }
    }

    // Reconcile stale IngestionJob rows left in queued/processing from prior crashes so dedupeKey doesn't permanently block re-runs
    try {
      const staleBefore = new Date(Date.now() - 15 * 60_000);
      const reconciled = await prisma.ingestionJob.updateMany({
        where: {
          status: { in: ['queued', 'processing'] },
          updatedAt: { lt: staleBefore },
        },
        data: {
          status: 'failed',
          error: 'Stale job reconciled after worker restart',
          completedAt: new Date(),
        },
      });
      if (reconciled.count > 0) {
        console.warn(`[Workers] Reconciled ${reconciled.count} stale IngestionJob(s).`);
      }
    } catch {
      // Non-fatal if DB is temporarily unreachable at boot
    }

    workersInitialized = true;
    console.log('[Workers] All 4 BullMQ background workers initialized (indexing, pr-review, doc-ingestion, resume-analysis).');
    return true;
  })().finally(() => {
    initializingPromise = null;
  });

  return initializingPromise;
}

export function attachRedisWorkerLifecycle(): void {
  connection.on('ready', () => {
    if (!workersInitialized) {
      void initBackgroundWorkers().catch((err) => {
        console.error('[Workers] Failed to initialize workers on Redis ready:', err?.message || err);
      });
    }
  });
}

export async function shutdownBackgroundWorkers(): Promise<void> {
  await Promise.allSettled(activeWorkers.map((w) => w.close()));
  await Promise.allSettled(registeredQueues.map((q) => q.close()));
}

export async function getRedisQueueMetrics(): Promise<{
  workersActive: number;
  lastJobCompletedAt: string | null;
  stalledJobs: number;
  totals: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
  };
  queues: QueueMetricSnapshot[];
}> {
  const ready = await checkRedisHealth();
  if (!ready) {
    return {
      workersActive: 0,
      lastJobCompletedAt,
      stalledJobs: stalledJobsCount,
      totals: { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 },
      queues: [],
    };
  }

  if (registeredQueues.length === 0) {
    const [
      { indexingQueue },
      { prReviewQueue },
      { docIngestionQueue },
      { resumeAnalysisQueue },
    ] = await Promise.all([
      import('../queues/indexing.queue'),
      import('../queues/pr_review.queue'),
      import('../queues/doc_ingestion.queue'),
      import('../queues/resume_analysis.queue'),
    ]);
    registeredQueues.push(indexingQueue, prReviewQueue, docIngestionQueue, resumeAnalysisQueue);
  }

  const queues: QueueMetricSnapshot[] = [];
  const totals = { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };

  await Promise.all(
    registeredQueues.map(async (q) => {
      try {
        const [counts, isPaused] = await Promise.all([
          q.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
          q.isPaused().catch(() => false),
        ]);
        const snap: QueueMetricSnapshot = {
          name: q.name,
          waiting: counts.waiting || 0,
          active: counts.active || 0,
          completed: counts.completed || 0,
          failed: counts.failed || 0,
          delayed: counts.delayed || 0,
          paused: isPaused ? 1 : 0,
        };
        queues.push(snap);
        totals.waiting += snap.waiting;
        totals.active += snap.active;
        totals.completed += snap.completed;
        totals.failed += snap.failed;
        totals.delayed += snap.delayed;
      } catch {
        queues.push({
          name: q.name,
          waiting: 0,
          active: 0,
          completed: 0,
          failed: 0,
          delayed: 0,
          paused: 0,
        });
      }
    })
  );

  return {
    workersActive: workersInitialized ? activeWorkers.length : 0,
    lastJobCompletedAt,
    stalledJobs: stalledJobsCount,
    totals,
    queues,
  };
}
