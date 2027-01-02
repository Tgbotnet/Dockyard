import { Worker } from 'bullmq';
import { config } from './config.js';
import { initDb, query, queryOne } from './db.js';
import { newRedis, redis } from './lib/redis.js';
import { performDeploy, createDeployment } from './lib/deploy.js';
import { startMetricsCollector } from './lib/metrics.js';
import { startDeploymentReconciler, getDockerDaemonId } from './lib/reconcile.js';
import { startRetentionCleaner } from './lib/retention.js';
import { startDockerDoctor } from './lib/doctor.js';

console.log('[worker] starting, redis:', config.redisUrl, 'queue:', config.deployQueueName);

// Keep the worker alive on stray errors so one bad job cannot stop the queue.
process.on('uncaughtException', (err) => {
  console.error('[worker] uncaughtException:', err?.stack || err);
});
process.on('unhandledRejection', (err: any) => {
  console.error('[worker] unhandledRejection:', err?.stack || err);
});

const DEPLOY_TIMEOUT_MS = config.deployTimeoutMs;
// Simple per-(service, env) lock chain to serialize concurrent deploys of the same service.
const serviceLocks = new Map<string, Promise<unknown>>();
let bootstrapInFlight = false;

async function withServiceLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = serviceLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => {
    release = r;
  });
  serviceLocks.set(key, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (serviceLocks.get(key) === next) serviceLocks.delete(key);
  }
}

async function bootstrapMissingServices(): Promise<void> {
  if (!config.autoBootstrapDeploy) return;
  if (bootstrapInFlight) return;
  bootstrapInFlight = true;
  try {
    const localDaemonId = await getDockerDaemonId();
    const rows = await query<{
      service_id: string;
      service_name: string;
      environment_id: string;
      source_type: string;
      image: string | null;
      repo_url: string | null;
      dep_status: string | null;
      dep_docker_id: string | null;
      dep_container_id: string | null;
    }>(
      `SELECT s.id AS service_id, s.name AS service_name, e.id AS environment_id,
              s.source_type, s.image, s.repo_url,
              d.status AS dep_status, d.docker_id AS dep_docker_id, d.container_id AS dep_container_id
         FROM services s
         JOIN environments e ON e.project_id = s.project_id AND e.is_default = true
         LEFT JOIN LATERAL (
           SELECT status, docker_id, container_id FROM deployments dd
            WHERE dd.service_id = s.id AND dd.environment_id = e.id
            ORDER BY dd.created_at DESC LIMIT 1
         ) d ON true`
    );
    let queued = 0;
    for (const r of rows) {
      if (r.source_type === 'image' && !r.image) continue;
      if (r.source_type === 'repo' && !r.repo_url) continue;
      if (
        r.dep_status &&
        ['queued', 'building', 'deploying', 'stopped', 'removed'].includes(r.dep_status)
      ) {
        continue;
      }
      if (r.dep_status === 'active' && r.dep_docker_id && localDaemonId && r.dep_docker_id === localDaemonId) {
        continue;
      }
      await createDeployment({ serviceId: r.service_id, environmentId: r.environment_id });
      queued++;
      console.log(`[worker] auto-bootstrap queued ${r.service_name}`);
    }
    if (queued > 0) console.log(`[worker] auto-bootstrap queued ${queued} service(s)`);
  } catch (err: any) {
    console.warn(`[worker] auto-bootstrap failed: ${err?.message || err}`);
  } finally {
    bootstrapInFlight = false;
  }
}

async function main() {
  await initDb();
  startDeploymentReconciler(20_000);
  startMetricsCollector(30_000);
  startRetentionCleaner();
  startDockerDoctor();
  void bootstrapMissingServices();
  if (config.autoBootstrapDeploy) {
    const timer = setInterval(() => {
      void bootstrapMissingServices();
    }, 30_000);
    timer.unref?.();
  }

  const worker = new Worker(
    config.deployQueueName,
    async (job) => {
      const { deploymentId, skipBuild, rollbackFromId } = job.data as {
        deploymentId: string;
        skipBuild?: boolean;
        rollbackFromId?: string;
      };
      console.log(`[worker] job ${job.id}: deploy ${deploymentId} skipBuild=${Boolean(skipBuild)}`);

      const depRow = await queryOne(
        'SELECT service_id, environment_id FROM deployments WHERE id = $1',
        [deploymentId]
      );
      const lockKey = depRow ? `${depRow.service_id}:${depRow.environment_id}` : deploymentId;

      return withServiceLock(lockKey, async () => {
        const ctrl = new AbortController();
        const cancelSub = newRedis();
        const cancelChannel = `rc:cancel:${deploymentId}`;
        await cancelSub.subscribe(cancelChannel).catch(() => {});
        cancelSub.on('message', () => {
          ctrl.abort();
        });

        const timer = setTimeout(() => {
          ctrl.abort();
          void query(
            `UPDATE deployments SET status = 'failed', error = $2, finished_at = now()
              WHERE id = $1 AND status IN ('queued','building','deploying')`,
            [deploymentId, `Deployment timed out after ${Math.round(DEPLOY_TIMEOUT_MS / 1000)}s`]
          ).catch(() => {});
        }, DEPLOY_TIMEOUT_MS);

        let result: { ok: boolean; error?: string };
        try {
          result = await performDeploy(deploymentId, Boolean(skipBuild), {
            signal: ctrl.signal,
            rollbackFromId,
          });
        } catch (err: any) {
          const message = err?.message ? String(err.message) : String(err);
          result = { ok: false, error: message };
          await query(
            `UPDATE deployments SET status = 'failed', error = $2, finished_at = now()
              WHERE id = $1 AND status IN ('queued','building','deploying')`,
            [deploymentId, message]
          ).catch(() => undefined);
        } finally {
          clearTimeout(timer);
          await cancelSub.unsubscribe(cancelChannel).catch(() => {});
          await cancelSub.quit().catch(() => {});
        }
        console.log(`[worker] job ${job.id} done:`, result.ok ? 'ok' : result.error);
        if (!result.ok) {
          throw new Error(result.error || 'Deployment failed');
        }
        return result;
      });
    },
    { connection: newRedis(), concurrency: 3 }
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
