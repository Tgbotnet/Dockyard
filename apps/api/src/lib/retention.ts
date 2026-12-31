import { config } from '../config.js';
import { pool } from '../db.js';
import { pruneDockerJunk } from './docker.js';
import { getActiveDeployCount } from './deploy.js';

export const ACTIVITY_RETENTION_DAYS = 7;
export const DEPLOYMENT_RETENTION_DAYS = 10;

let timer: NodeJS.Timeout | null = null;
let initTimer: NodeJS.Timeout | null = null;
let running = false;

/**
 * Remove expired records so Postgres stays lean:
 * - Activity/feed logs (audit_events, login_events, webhook_deliveries): 7 days
 * - Terminal deployment history (failed/crashed/stopped/removed/rolled_back): 10 days
 *   (Active, queued, building, and deploying rows are NEVER deleted. build_logs
 *    cascade-delete automatically via ON DELETE CASCADE.)
 */
export async function pruneOldData(): Promise<{
  auditEvents: number;
  loginEvents: number;
  webhookDeliveries: number;
  deployments: number;
  dockerImagesDeleted: number;
  dockerReclaimedBytes: number;
}> {
  if (running) {
    return {
      auditEvents: 0,
      loginEvents: 0,
      webhookDeliveries: 0,
      deployments: 0,
      dockerImagesDeleted: 0,
      dockerReclaimedBytes: 0,
    };
  }
  running = true;
  try {
    const auditRes = await pool
      .query(
        `DELETE FROM audit_events WHERE created_at < now() - ($1 || ' days')::interval`,
        [ACTIVITY_RETENTION_DAYS]
      )
      .catch(() => ({ rowCount: 0 }));

    const loginRes = await pool
      .query(
        `DELETE FROM login_events WHERE created_at < now() - ($1 || ' days')::interval`,
        [ACTIVITY_RETENTION_DAYS]
      )
      .catch(() => ({ rowCount: 0 }));

    const webhookRes = await pool
      .query(
        `DELETE FROM webhook_deliveries WHERE created_at < now() - ($1 || ' days')::interval`,
        [ACTIVITY_RETENTION_DAYS]
      )
      .catch(() => ({ rowCount: 0 }));

    const deployRes = await pool
      .query(
        `DELETE FROM deployments
          WHERE status IN ('failed', 'crashed', 'stopped', 'removed', 'rolled_back')
            AND COALESCE(finished_at, created_at) < now() - ($1 || ' days')::interval`,
        [DEPLOYMENT_RETENTION_DAYS]
      )
      .catch(() => ({ rowCount: 0 }));

    let dockerImagesDeleted = 0;
    let dockerReclaimedBytes = 0;
    if (config.autoPruneDocker && getActiveDeployCount() === 0) {
      const d = await pruneDockerJunk({ unusedAge: config.autoPruneImageAge, includeBuildCache: true }).catch(
        () => null
      );
      if (d) {
        dockerImagesDeleted = d.imagesDeleted;
        dockerReclaimedBytes = d.imagesReclaimedBytes + d.buildCacheReclaimedBytes;
      }
    }

    const counts = {
      auditEvents: auditRes.rowCount || 0,
      loginEvents: loginRes.rowCount || 0,
      webhookDeliveries: webhookRes.rowCount || 0,
      deployments: deployRes.rowCount || 0,
      dockerImagesDeleted,
      dockerReclaimedBytes,
    };

    if (
      counts.auditEvents > 0 ||
      counts.loginEvents > 0 ||
      counts.webhookDeliveries > 0 ||
      counts.deployments > 0 ||
      counts.dockerImagesDeleted > 0 ||
      counts.dockerReclaimedBytes > 0
    ) {
      const mb = (counts.dockerReclaimedBytes / (1024 * 1024)).toFixed(1);
      console.log(
        `[retention] pruned audit=${counts.auditEvents} logins=${counts.loginEvents} ` +
          `webhooks=${counts.webhookDeliveries} deployments=${counts.deployments} ` +
          `dockerImages=${counts.dockerImagesDeleted} dockerReclaimed=${mb}MB`
      );
    }

    return counts;
  } finally {
    running = false;
  }
}

export function startRetentionCleaner(intervalMs = 60 * 60 * 1000): void {
  if (timer || initTimer) return;
  initTimer = setTimeout(() => {
    void pruneOldData();
  }, 15_000);
  initTimer.unref?.();
  timer = setInterval(() => {
    void pruneOldData();
  }, intervalMs);
  timer.unref?.();
}
