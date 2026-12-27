import { query } from '../db.js';
import { docker } from './docker.js';

export function computeContainerStats(stats: any) {
  const cpuDelta =
    (stats?.cpu_stats?.cpu_usage?.total_usage || 0) -
    (stats?.precpu_stats?.cpu_usage?.total_usage || 0);
  const sysDelta =
    (stats?.cpu_stats?.system_cpu_usage || 0) -
    (stats?.precpu_stats?.system_cpu_usage || 0);
  const ncpu = stats?.cpu_stats?.online_cpus || stats?.cpu_stats?.cpu_usage?.percpu_usage?.length || 1;
  const cpuPercent =
    sysDelta > 0 && cpuDelta > 0 ? Math.max(0, (cpuDelta / sysDelta) * ncpu * 100) : 0;

  // Exclude inactive_file / cache so memory matches docker stats closely.
  const rawUsage = Number(stats?.memory_stats?.usage || 0);
  const cache = Number(
    stats?.memory_stats?.stats?.inactive_file ?? stats?.memory_stats?.stats?.cache ?? 0
  );
  const memoryBytes = Math.max(0, rawUsage - cache);
  const memoryLimit = Number(stats?.memory_stats?.limit || 0);

  let netRx = 0;
  let netTx = 0;
  if (stats?.networks && typeof stats.networks === 'object') {
    for (const iface of Object.values<any>(stats.networks)) {
      netRx += Number(iface?.rx_bytes || 0);
      netTx += Number(iface?.tx_bytes || 0);
    }
  }
  return {
    cpuPercent: Number(cpuPercent.toFixed(2)),
    memoryBytes,
    memoryLimit,
    netRx,
    netTx,
  };
}

let timer: NodeJS.Timeout | null = null;
let collecting = false;

async function collectOnce(): Promise<void> {
  if (collecting) return;
  collecting = true;
  try {
    const active = await query(
      `SELECT service_id, environment_id, container_id
         FROM deployments
        WHERE status = 'active' AND container_id IS NOT NULL`
    );
    await Promise.all(
      active.map(async (row) => {
        try {
          const stats = await docker.getContainer(row.container_id).stats({ stream: false });
          const s = computeContainerStats(stats);
          await query(
            `INSERT INTO metrics_samples (service_id, environment_id, cpu_percent, memory_bytes, memory_limit, net_rx, net_tx)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [row.service_id, row.environment_id, s.cpuPercent, s.memoryBytes, s.memoryLimit, s.netRx, s.netTx]
          );
        } catch {
          // Skip transient inspect errors or stopped containers.
        }
      })
    );
    // Keep last 24 hours of samples.
    await query(`DELETE FROM metrics_samples WHERE created_at < now() - interval '24 hours'`);
  } catch {
    /* ignore */
  } finally {
    collecting = false;
  }
}

export function startMetricsCollector(intervalMs = 30_000): void {
  if (timer) return;
  // Delay initial sweep slightly so startup stays snappy.
  const init = setTimeout(() => {
    void collectOnce();
  }, 5000);
  init.unref?.();
  timer = setInterval(() => {
    void collectOnce();
  }, intervalMs);
  timer.unref?.();
}
