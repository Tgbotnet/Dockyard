import net from 'node:net';
import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { docker } from '../lib/docker.js';
import { pingRedisWithTimeout, redis } from '../lib/redis.js';
import { config } from '../config.js';
import { recordAudit } from '../lib/audit.js';
import { createDeployment } from '../lib/deploy.js';
import { getDockerDaemonId } from '../lib/reconcile.js';
import { getTunnelStatus } from '../lib/tunnel.js';

function tcpPing(host: string, port: number, timeoutMs = 800): Promise<{ ok: boolean; latencyMs: number | null }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, latencyMs: ok ? Date.now() - started : null });
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function redisInfoMap(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([^:#]+):(.+)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

function engineFor(image?: string | null, name?: string): string {
  const s = `${image || ''} ${name || ''}`.toLowerCase();
  if (s.includes('postgres')) return 'PostgreSQL';
  if (s.includes('mysql') || s.includes('maria')) return 'MySQL';
  if (s.includes('mongo')) return 'MongoDB';
  if (s.includes('redis')) return 'Redis';
  return 'Database';
}

export async function healthRoutes(app: FastifyInstance) {
  // Detailed health for the control-plane database, Redis and every managed database service.
  app.get('/api/health/databases', async () => {
    // ---- Control-plane PostgreSQL ----
    const pg: Record<string, any> = { status: 'error' };
    try {
      const t0 = Date.now();
      const row = await queryOne(
        `SELECT version() AS version,
                pg_database_size(current_database()) AS size_bytes,
                (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections,
                current_setting('max_connections')::int AS max_connections,
                pg_postmaster_start_time() AS started_at`
      );
      pg.latencyMs = Date.now() - t0;
      pg.status = 'ok';
      pg.version = String(row?.version || '').split(' ').slice(0, 2).join(' ');
      pg.sizeBytes = Number(row?.size_bytes || 0);
      pg.connections = Number(row?.connections || 0);
      pg.maxConnections = Number(row?.max_connections || 0);
      pg.startedAt = row?.started_at;
      const counts = await queryOne(
        `SELECT (SELECT count(*)::int FROM projects) AS projects,
                (SELECT count(*)::int FROM services) AS services,
                (SELECT count(*)::int FROM deployments) AS deployments`
      );
      pg.counts = {
        projects: Number(counts?.projects || 0),
        services: Number(counts?.services || 0),
        deployments: Number(counts?.deployments || 0),
      };
    } catch (err: any) {
      pg.error = err?.message || String(err);
    }

    // ---- Control-plane Redis ----
    const rd: Record<string, any> = { status: 'error' };
    try {
      const t0 = Date.now();
      const pong = await pingRedisWithTimeout(2500);
      rd.latencyMs = Date.now() - t0;
      rd.status = pong === 'PONG' ? 'ok' : 'error';
      const info = redisInfoMap(await redis.info());
      rd.version = info.redis_version || null;
      rd.memoryUsed = info.used_memory_human || null;
      rd.connectedClients = info.connected_clients ? Number(info.connected_clients) : null;
      rd.uptimeSeconds = info.uptime_in_seconds ? Number(info.uptime_in_seconds) : null;
    } catch (err: any) {
      rd.error = err?.message || String(err);
    }

    // ---- Docker + tunnel ----
    let dockerStatus = 'error';
    let dockerError: string | undefined;
    try {
      dockerStatus = (await docker.ping()) ? 'ok' : 'error';
    } catch (err: any) {
      dockerError = err?.message || String(err);
    }
    let tunnel = 'unknown';
    try {
      tunnel = await getTunnelStatus();
    } catch (err: any) {
      tunnel = `error: ${err?.message || err}`;
    }

    // ---- Managed database services (templates use TCP health checks) ----
    const rows = await query(
      `SELECT s.id, s.name, s.image, s.port, s.host_port, s.public_networking,
              p.id AS project_id, p.name AS project_name,
              e.id AS environment_id, e.name AS environment_name, e.is_default,
              d.id AS deployment_id, d.status AS deployment_status, d.container_id,
              d.container_name, d.created_at AS deployment_created_at,
              d.finished_at AS deployment_finished_at
         FROM services s
         JOIN projects p ON p.id = s.project_id
         JOIN environments e ON e.project_id = p.id
         LEFT JOIN LATERAL (
           SELECT dd.* FROM deployments dd
            WHERE dd.service_id = s.id AND dd.environment_id = e.id
            ORDER BY dd.created_at DESC LIMIT 1
         ) d ON true
        WHERE s.check_type = 'tcp'
        ORDER BY p.name ASC, s.name ASC, e.created_at ASC`
    );

    const databases = await Promise.all(
      rows.map(async (r) => {
        let containerRunning = false;
        let containerState: string | null = null;
        let startedAt: string | null = null;
        let inspectError: string | null = null;
        if (r.container_id) {
          try {
            const info = await docker.getContainer(r.container_id).inspect();
            containerState = info.State?.Status || null;
            containerRunning = Boolean(info.State?.Running);
            startedAt = info.State?.StartedAt || null;
          } catch (err: any) {
            containerState = 'missing';
            inspectError = err?.message || 'Container not found';
          }
        }

        // TCP probe the published host port (when the container is running).
        let reachable: boolean | null = null;
        let latencyMs: number | null = null;
        if (containerRunning && r.host_port) {
          const ping = await tcpPing('127.0.0.1', Number(r.host_port));
          reachable = ping.ok;
          latencyMs = ping.latencyMs;
        }

        let state: 'healthy' | 'starting' | 'unhealthy' | 'stopped' | 'not_deployed';
        const depStatus = r.deployment_status as string | undefined;
        if (!depStatus) state = 'not_deployed';
        else if (depStatus === 'queued' || depStatus === 'building' || depStatus === 'deploying') state = 'starting';
        else if (depStatus === 'active' && containerRunning && reachable !== false) state = 'healthy';
        else if (depStatus === 'active' || depStatus === 'failed' || depStatus === 'crashed') state = 'unhealthy';
        else state = 'stopped';

        const eng = engineFor(r.image, r.name);
        const defaultPort =
          eng === 'Redis' ? 6379 : eng === 'MySQL' ? 3306 : eng === 'MongoDB' ? 27017 : 5432;

        return {
          id: `${r.id}:${r.environment_id}`,
          serviceId: r.id,
          projectId: r.project_id,
          projectName: r.project_name,
          environmentId: r.environment_id,
          environmentName: r.environment_name,
          name: r.name,
          engine: eng,
          image: r.image,
          port: r.port || defaultPort,
          hostPort: r.host_port,
          internalHost: `${String(r.name).toLowerCase().replace(/[^a-z0-9-]/g, '-')}.railway.internal:${r.port || defaultPort}`,
          state,
          deploymentStatus: depStatus || 'idle',
          deploymentId: r.deployment_id || null,
          containerName: r.container_name || null,
          containerState,
          containerRunning,
          reachable,
          latencyMs,
          error:
            inspectError ||
            (reachable === false && containerRunning
              ? `TCP probe to localhost:${r.host_port} failed`
              : null),
          startedAt,
          lastDeployedAt: r.deployment_finished_at || r.deployment_created_at || null,
        };
      })
    );

    const healthyDbs = databases.filter((d) => d.state === 'healthy').length;
    const ok = pg.status === 'ok' && rd.status === 'ok' && dockerStatus === 'ok';

    return {
      ok,
      checkedAt: new Date().toISOString(),
      control: {
        postgres: pg,
        redis: rd,
        docker: { status: dockerStatus, error: dockerError },
        cloudflareTunnel: tunnel,
      },
      databases,
      summary: {
        total: databases.length,
        healthy: healthyDbs,
        unhealthy: databases.filter((d) => d.state === 'unhealthy').length,
        starting: databases.filter((d) => d.state === 'starting').length,
        stopped: databases.filter((d) => d.state === 'stopped' || d.state === 'not_deployed').length,
      },
    };
  });

  // ---- Server portability & one-click migration ----
  app.get('/api/server/migration-status', async () => {
    const localDaemonId = await getDockerDaemonId();
    const rows = await query<{
      service_id: string;
      service_name: string;
      project_id: string;
      project_name: string;
      environment_id: string;
      environment_name: string;
      source_type: string;
      image: string | null;
      repo_url: string | null;
      dep_id: string | null;
      dep_status: string | null;
      dep_container_id: string | null;
      dep_docker_id: string | null;
    }>(
      `SELECT s.id AS service_id, s.name AS service_name,
              p.id AS project_id, p.name AS project_name,
              e.id AS environment_id, e.name AS environment_name,
              s.source_type, s.image, s.repo_url,
              d.id AS dep_id, d.status AS dep_status,
              d.container_id AS dep_container_id, d.docker_id AS dep_docker_id
         FROM services s
         JOIN projects p ON p.id = s.project_id
         JOIN environments e ON e.project_id = p.id AND e.is_default = true
         LEFT JOIN LATERAL (
           SELECT id, status, container_id, docker_id FROM deployments dd
            WHERE dd.service_id = s.id AND dd.environment_id = e.id
            ORDER BY dd.created_at DESC LIMIT 1
         ) d ON true
        ORDER BY p.name ASC, s.name ASC`
    );

    const services = await Promise.all(
      rows.map(async (r) => {
        const deployable = Boolean(
          (r.source_type === 'image' && r.image) || (r.source_type === 'repo' && r.repo_url)
        );
        let runningHere = false;
        if (r.dep_container_id && r.dep_status === 'active') {
          try {
            const info = await docker.getContainer(r.dep_container_id).inspect();
            runningHere = Boolean(info?.State?.Running);
          } catch {
            runningHere = false;
          }
        }
        const onOtherServer = Boolean(
          !runningHere &&
            r.dep_status === 'active' &&
            r.dep_docker_id &&
            localDaemonId &&
            r.dep_docker_id !== localDaemonId
        );
        const deploying = Boolean(
          r.dep_status && ['queued', 'building', 'deploying'].includes(r.dep_status)
        );
        return {
          serviceId: r.service_id,
          serviceName: r.service_name,
          projectId: r.project_id,
          projectName: r.project_name,
          environmentId: r.environment_id,
          environmentName: r.environment_name,
          sourceType: r.source_type,
          status: r.dep_status || 'idle',
          deployable,
          runningHere,
          onOtherServer,
          deploying,
          needsRestore: deployable && !runningHere && !deploying,
        };
      })
    );

    return {
      localDaemonId,
      serverId: config.serverId || null,
      queueName: config.deployQueueName,
      autoBootstrapDeploy: config.autoBootstrapDeploy,
      totalServices: services.length,
      runningHere: services.filter((s) => s.runningHere).length,
      onOtherServer: services.filter((s) => s.onOtherServer).length,
      missingHere: services.filter((s) => s.needsRestore).length,
      services,
    };
  });

  app.post('/api/server/redeploy-all', async (req) => {
    const body = (req.body || {}) as { includeRunning?: boolean; projectId?: string };
    const includeRunning = Boolean(body.includeRunning);
    const rows = await query<{
      service_id: string;
      service_name: string;
      project_id: string;
      environment_id: string;
      source_type: string;
      image: string | null;
      repo_url: string | null;
      dep_status: string | null;
      dep_container_id: string | null;
    }>(
      `SELECT s.id AS service_id, s.name AS service_name, s.project_id,
              e.id AS environment_id, s.source_type, s.image, s.repo_url,
              d.status AS dep_status, d.container_id AS dep_container_id
         FROM services s
         JOIN environments e ON e.project_id = s.project_id AND e.is_default = true
         LEFT JOIN LATERAL (
           SELECT status, container_id FROM deployments dd
            WHERE dd.service_id = s.id AND dd.environment_id = e.id
            ORDER BY dd.created_at DESC LIMIT 1
         ) d ON true
        ${body.projectId ? 'WHERE s.project_id = $1' : ''}
        ORDER BY s.created_at ASC`,
      body.projectId ? [body.projectId] : []
    );

    const queued: Array<{ serviceId: string; serviceName: string; deploymentId: string }> = [];
    const skipped: Array<{ serviceId: string; serviceName: string; reason: string }> = [];

    for (const r of rows) {
      if ((r.source_type === 'image' && !r.image) || (r.source_type === 'repo' && !r.repo_url)) {
        skipped.push({ serviceId: r.service_id, serviceName: r.service_name, reason: 'missing source' });
        continue;
      }
      if (r.dep_status && ['queued', 'building', 'deploying'].includes(r.dep_status)) {
        skipped.push({ serviceId: r.service_id, serviceName: r.service_name, reason: 'already deploying' });
        continue;
      }
      if (!includeRunning && r.dep_container_id && r.dep_status === 'active') {
        const runningHere = await docker
          .getContainer(r.dep_container_id)
          .inspect()
          .then((i) => Boolean(i?.State?.Running))
          .catch(() => false);
        if (runningHere) {
          skipped.push({ serviceId: r.service_id, serviceName: r.service_name, reason: 'already running here' });
          continue;
        }
      }
      const dep = await createDeployment({
        serviceId: r.service_id,
        environmentId: r.environment_id,
      });
      queued.push({ serviceId: r.service_id, serviceName: r.service_name, deploymentId: dep.id });
    }

    await recordAudit({
      action: 'server.restore_all',
      targetType: 'server',
      targetName: config.serverId || 'local',
      detail: { queuedCount: queued.length, skippedCount: skipped.length, includeRunning },
    });

    return { ok: true, queued, skipped };
  });
}
