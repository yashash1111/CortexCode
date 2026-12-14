import 'dotenv/config';
import app from './app';
import { checkRedisHealth } from './config/redis';
import { validateAIConfigAtStartup } from './modules/ai/services/aiConfig';

const PORT = process.env.PORT || 3001;

validateAIConfigAtStartup();

app.listen(Number(PORT), '0.0.0.0', async () => {
  console.log(`Server is running on port ${PORT}`);
  const redisReady = await checkRedisHealth();
  if (redisReady) {
    await Promise.all([
      import('./jobs/workers/indexing.worker'),
      import('./jobs/workers/pr_review.worker'),
      import('./jobs/workers/doc_ingestion.worker'),
    ]);
    console.log('Background workers initialized');
  } else {
    console.warn('[Workers] Redis unavailable — skipping background queue workers (API server running normally).');
  }
});
