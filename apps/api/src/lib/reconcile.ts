import { query } from '../db.js';
import { recordAudit } from './audit.js';
import { docker, removeContainerById, stopContainerById } from './docker.js';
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

    const isOom = Boolean(info?.State?.OOMKilled);
    const isCrash = isOom || (exitCode !== null && exitCode !== 0);
    const nextStatus = isCrash ? 'crashed' : 'stopped';
    const msg = isOom
      ? `Container was killed by OOM (out of memory, exit code ${exitCode ?? 137}) — increase its memory limit or check /dev/shm usage`
      : info?.State?.Error ||
        `Container is not running (state: ${stateStatus}${exitCode !== null ? `, exit code ${exitCode}` : ''})`;
    await markStatusAndBroadcast(dep, nextStatus, msg);
    return nextStatus;
  } finally {
    inFlight.delete(dep.id);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORPHAN_GRACE_MS = 2 * 60 * 1000;

/**
 * Stop and remove local managed containers whose deployment was stopped, removed,
 * superseded, deleted, or moved to another Docker server sharing the same DB.
 * Prevents duplicate/ghost Telegram bots when switching or redeploying across servers.
 */
async function reconcileSupersededLocalContainers(): Promise<void> {
  const localDaemonId = await getDockerDaemonId();
  const containers = await docker
    .listContainers({ filters: { label: ['railclone.managed=true'] } })
    .catch(() => []);

  const candidates = containers.filter((c) => {
    const labels = c.Labels || {};
    if (labels['railclone.role'] === 'cloudflare-tunnel') return false;
    const depId = labels['railclone.deployment_id'];
    return Boolean(depId && UUID_RE.test(depId));
  });
  if (candidates.length === 0) return;

  const depIds = Array.from(new Set(candidates.map((c) => c.Labels['railclone.deployment_id'])));
  // If Postgres is unreachable, abort immediately so we never stop healthy containers.
  const rows = await query<{
    id: string;
    status: string;
    docker_id: string | null;
    service_id: string | null;
    environment_id: string | null;
  }>(
    `SELECT id::text AS id, status, docker_id, service_id::text AS service_id, environment_id::text AS environment_id
       FROM deployments
      WHERE id = ANY($1::uuid[])`,
    [depIds]
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const now = Date.now();

  for (const c of candidates) {
    const labels = c.Labels || {};
    const depId = labels['railclone.deployment_id'];
    const serviceName = labels['railclone.service_name'] || (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, '');
    const containerName = (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, '');
    const createdMs = Number(c.Created || 0) * 1000;
    const ageMs = createdMs > 0 ? now - createdMs : 0;
    const row = byId.get(depId);

    let reason: string | null = null;
    if (!row) {
      if (ageMs >= ORPHAN_GRACE_MS) {
        reason = 'deployment deleted from database (likely deleted or replaced on another server)';
      }
    } else if (['stopped', 'removed', 'rolled_back', 'failed', 'crashed'].includes(row.status)) {
      reason = `deployment is marked '${row.status}' in database`;
    } else if (row.docker_id && localDaemonId && row.docker_id !== localDaemonId) {
      reason = `deployment belongs to another Docker host (${row.docker_id.slice(0, 8)})`;
    }

    if (!reason) continue;
    if (inFlight.has(depId)) continue;
    inFlight.add(depId);
    try {
      console.log(`[reconcile] stopping ghost container ${containerName} (${serviceName}): ${reason}`);
      await stopContainerById(c.Id);
      await removeContainerById(c.Id);
      await recordAudit({
        actor: 'reconciler',
        action: 'reconcile.stop_ghost',
        targetType: 'service',
        targetId: row?.service_id || labels['railclone.service_id'] || undefined,
        targetName: serviceName,
        projectId: labels['railclone.project_id'] || null,
        environmentId: row?.environment_id || labels['railclone.environment_id'] || null,
        detail: {
          containerName,
          containerId: c.Id.slice(0, 12),
          deploymentId: depId,
          reason,
        },
      }).catch(() => {});
    } catch (err: any) {
      console.warn(`[reconcile] failed to stop ghost container ${containerName}: ${err?.message || err}`);
    } finally {
      inFlight.delete(depId);
    }
  }
}

/**
 * Reconcile all DB-"active" deployments with Docker, and stop any local ghost
 * containers whose deployments were stopped/deleted/moved on another server.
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
    await reconcileSupersededLocalContainers().catch((err) => {
      console.warn(`[reconcile] ghost container check failed: ${err?.message || err}`);
    });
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
