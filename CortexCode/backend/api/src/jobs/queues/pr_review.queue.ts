import { Queue } from 'bullmq';
import { connection, getQueuePrefix } from '../../config/redis';

export const prReviewQueue = new Queue('pr-review', { connection, prefix: getQueuePrefix() });

prReviewQueue.on('error', (err) => {
  console.error('[PRReviewQueue] Redis error:', err.message);
});

export async function addPRReviewJob(repositoryId: string, prNumber: number) {
  await prReviewQueue.add('review', { repositoryId, prNumber }, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 100,
    removeOnFail: 100,
  });
}
