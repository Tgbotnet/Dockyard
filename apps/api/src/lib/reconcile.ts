import { query } from '../db.js';
import { docker } from './docker.js';
import { publish, CHANNELS } from './redis.js';

interface ActiveDeploymentRow {
  id: string;
  service_id: string;
  environment_id: string;
  container_id: string | null;
  container_name: string | null;
  service_name: string;
  restart_policy: string | null;
  docker_id?: string | null;
}

const inFlight = new Set<string>();
let running = false;
let started = false;
let cachedDaemonId: string | null = null;

export async function getDockerDaemonId(): Promise<string | null> {
  if (cachedDaemonId) return cachedDaemonId;
  try {
    const info = await docker.info();
    cachedDaemonId = info?.ID || null;
  } catch {
    cachedDaemonId = null;
  }
  return cachedDaemonId;
}

async function markStatusAndBroadcast(
  dep: ActiveDeploymentRow,
  status: 'active' | 'crashed' | 'stopped',
  error: string | null
) {
  if (status === 'active') {
    await query(`UPDATE deployments SET status = 'active', error = NULL WHERE id = $1`, [dep.id]).catch(
      () => {}
    );
  } else {
    await query(
      `UPDATE deployments
          SET status = $2,
              error = $3,
              finished_at = COALESCE(finished_at, now())
        WHERE id = $1 AND status = 'active'`,
      [dep.id, status, error]
    ).catch(() => {});
  }
  await publish(
    CHANNELS.envEvents(dep.environment_id),
    JSON.stringify({ type: 'deployment', serviceId: dep.service_id, status, deploymentId: dep.id })
  ).catch(() => {});
}

/**
 * Inspect a single DB-"active" deployment against live Docker state.
 * - If running: no-op.
 * - If stopped/exited/created and restart_policy is 'always'/'unless-stopped':
 *   attempt to start the container automatically.
 * - If missing or cannot be started: mark deployment 'crashed' or 'stopped'
 *   and broadcast so the UI never displays stale "Active" status or logs.
 */
export async function reconcileSingleDeployment(
  dep: ActiveDeploymentRow,
  allowAutoStart = true
): Promise<'running' | 'restarted' | 'crashed' | 'stopped' | 'skipped'> {
  if (inFlight.has(dep.id)) return 'skipped';
  inFlight.add(dep.id);
  try {
    // If this deployment was created on a different Docker host sharing the same DB,
    // do not touch its status when its container isn't present on our local daemon.
    const localDaemonId = await getDockerDaemonId();
    if (dep.docker_id && localDaemonId && dep.docker_id !== localDaemonId) {
      return 'skipped';
    }

    if (!dep.container_id) {
      await markStatusAndBroadcast(dep, 'stopped', 'Container missing — no container ID recorded');
      return 'stopped';
    }

    let info: any;
    try {
      info = await docker.getContainer(dep.container_id).inspect();
    } catch (err: any) {
      if (err?.statusCode === 404) {
        await markStatusAndBroadcast(
          dep,
          'stopped',
          'Container not found in Docker (removed or lost after restart)'
        );
        return 'stopped';
      }
      return 'skipped';
    }

    if (info?.State?.Running) {
      return 'running';
    }

    const stateStatus = String(info?.State?.Status || 'exited');
    const exitCode = typeof info?.State?.ExitCode === 'number' ? info.State.ExitCode : null;
    const policy = String(dep.restart_policy || 'unless-stopped');
    const shouldRestart =
      allowAutoStart && (policy === 'always' || policy === 'unless-stopped');

    if (shouldRestart) {
      try {
        console.log(
          `[reconcile] container ${dep.container_name || dep.container_id.slice(0, 12)} is ${stateStatus} — auto-starting (policy=${policy})`
        );
        await docker.getContainer(dep.container_id).start();
        const after = await docker.getContainer(dep.container_id).inspect().catch(() => null);
        if (after?.State?.Running) {
          await markStatusAndBroadcast(dep, 'active', null);
          return 'restarted';
        }
      } catch (err: any) {
        const msg = `Container was ${stateStatus}; auto-start failed: ${err?.message || err}`;
        await markStatusAndBroadcast(dep, exitCode && exitCode !== 0 ? 'crashed' : 'stopped', msg);
        return exitCode && exitCode !== 0 ? 'crashed' : 'stopped';
      }
    }

    const isCrash = exitCode !== null && exitCode !== 0;
    const nextStatus = isCrash ? 'crashed' : 'stopped';
    const msg =
      info?.State?.Error ||
      `Container is not running (state: ${stateStatus}${exitCode !== null ? `, exit code ${exitCode}` : ''})`;
    await markStatusAndBroadcast(dep, nextStatus, msg);
    return nextStatus;
  } finally {
    inFlight.delete(dep.id);
  }
}

/**
 * Reconcile all DB-"active" deployments with Docker.
 * Safe to run repeatedly; overlapping ticks are skipped.
 */
export async function reconcileDeployments(allowAutoStart = true): Promise<void> {
  if (running) return;
  running = true;
  try {
    const active = await query<ActiveDeploymentRow>(
      `SELECT d.id, d.service_id, d.environment_id, d.container_id, d.container_name, d.docker_id,
              s.name AS service_name, s.restart_policy
         FROM deployments d
         JOIN services s ON s.id = d.service_id
        WHERE d.status = 'active'`
    );
    for (const dep of active) {
      await reconcileSingleDeployment(dep, allowAutoStart).catch((err) => {
        console.warn(`[reconcile] failed for ${dep.service_name}: ${err?.message || err}`);
      });
    }
  } catch (err: any) {
    console.warn(`[reconcile] query failed: ${err?.message || err}`);
  } finally {
    running = false;
  }
}

/** Run reconciliation immediately on startup and periodically thereafter. */
export function startDeploymentReconciler(intervalMs = 20_000): void {
  if (started) return;
  started = true;
  void reconcileDeployments(true);
  const timer = setInterval(() => {
    void reconcileDeployments(true);
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
}
