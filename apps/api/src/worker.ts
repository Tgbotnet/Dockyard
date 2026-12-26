import { Worker } from 'bullmq';
import { config } from './config.js';
import { initDb, query } from './db.js';
import { newRedis, redis } from './lib/redis.js';
import { performDeploy } from './lib/deploy.js';

console.log('[worker] starting, redis:', config.redisUrl);

// Keep the worker alive on stray errors so one bad job cannot stop the queue.
process.on('uncaughtException', (err) => {
  console.error('[worker] uncaughtException:', err?.stack || err);
});
process.on('unhandledRejection', (err: any) => {
  console.error('[worker] unhandledRejection:', err?.stack || err);
});

const DEPLOY_TIMEOUT_MS = Number(process.env.DEPLOY_TIMEOUT_MS || 300000);

async function main() {
  await initDb();

  const worker = new Worker(
    'deploy',
    async (job) => {
      const { deploymentId, skipBuild } = job.data as { deploymentId: string; skipBuild?: boolean };
      console.log(`[worker] job ${job.id}: deploy ${deploymentId} skipBuild=${Boolean(skipBuild)}`);

      let timer: NodeJS.Timeout | undefined;
      let result: { ok: boolean; error?: string };
      try {
        result = await Promise.race([
          performDeploy(deploymentId, Boolean(skipBuild)),
          new Promise<{ ok: boolean; error: string }>((resolve) => {
            timer = setTimeout(async () => {
              try {
                await query(
                  `UPDATE deployments SET status = 'failed', error = $2, finished_at = now()
                    WHERE id = $1 AND status IN ('queued','building','deploying')`,
                  [deploymentId, `Deployment timed out after ${Math.round(DEPLOY_TIMEOUT_MS / 1000)}s`]
                );
              } catch {
                /* ignore */
              }
              resolve({ ok: false, error: 'timeout' });
            }, DEPLOY_TIMEOUT_MS);
          }),
        ]);
      } catch (err: any) {
        // performDeploy itself threw (e.g. a DB write rejected the error text).
        // The deployment must not be left sitting on 'building'/'deploying'.
        const message = err?.message ? String(err.message) : String(err);
        result = { ok: false, error: message };
        try {
          await query(
            `UPDATE deployments SET status = 'failed', error = $2, finished_at = now()
              WHERE id = $1 AND status IN ('queued','building','deploying')`,
            [deploymentId, message]
          );
        } catch {
          await query(
            `UPDATE deployments SET status = 'failed', finished_at = now()
              WHERE id = $1 AND status IN ('queued','building','deploying')`,
            [deploymentId]
          ).catch(() => undefined);
        }
      }
      if (timer) clearTimeout(timer);
      console.log(`[worker] job ${job.id} done:`, result.ok ? 'ok' : result.error);
      return result;
    },
    { connection: newRedis(), concurrency: 2 }
  );

  worker.on('failed', (job, err) => {
    console.error(`[worker] job ${job?.id} failed:`, err.message);
  });
  worker.on('error', (err) => console.error('[worker] error:', err.message));

  process.on('SIGTERM', async () => {
    await worker.close();
    await redis.quit();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('[worker] fatal:', err);
  process.exit(1);
});
